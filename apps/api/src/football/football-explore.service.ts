import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  footballCatalogEntityTypeSchema,
  footballCatalogResponseSchema,
  type FootballCatalogEntityType,
  type FootballCatalogItem,
} from "@goal-app/contracts";
import { z } from "zod";

import { FootballProviderEntityService } from "./football-provider-entity.service";

const cursorSchema = z.object({
  query: z.string().nullable(),
  types: z.array(footballCatalogEntityTypeSchema).min(1).max(3),
  limit: z.number().int().min(1).max(50),
  pending: z
    .array(
      z.object({
        kind: footballCatalogEntityTypeSchema,
        offset: z.number().int().min(0).max(1_000_000),
        source: z.enum(["saved", "provider"]),
      }),
    )
    .min(1)
    .max(3),
  unavailable: z.array(footballCatalogEntityTypeSchema).max(2),
});
type CatalogCursor = z.infer<typeof cursorSchema>;

function readCursor(
  cursor: string,
  query: string | null,
  types: FootballCatalogEntityType[],
  limit: number,
): CatalogCursor {
  if (!/^[a-zA-Z0-9_-]{1,1024}$/.test(cursor))
    throw new BadRequestException("Invalid catalog cursor");
  try {
    const decoded = cursorSchema.parse(
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")),
    );
    const categories = [...decoded.pending.map((entry) => entry.kind), ...decoded.unavailable];
    if (
      decoded.query !== query ||
      decoded.limit !== limit ||
      decoded.types.join(",") !== types.join(",") ||
      new Set(categories).size !== categories.length ||
      categories.some((kind) => !types.includes(kind))
    ) {
      throw new Error();
    }
    return decoded;
  } catch {
    throw new BadRequestException("Invalid catalog cursor");
  }
}

@Injectable()
export class FootballExploreService {
  private readonly logger = new Logger("FootballExplore");

  constructor(
    @Inject(FootballProviderEntityService)
    private readonly entities: FootballProviderEntityService,
  ) {}

  async explore(input: { cursor?: string; limit?: number | string; q?: string; types?: string }) {
    const startedAt = performance.now();
    const query = input.q?.trim() || null;
    const limit = input.limit === undefined ? 30 : Number(input.limit);
    const requestedTypes = [...new Set((input.types ?? "league,team,player").split(","))];
    if (input.q !== undefined && (!query || query.length < 2 || query.length > 80)) {
      throw new BadRequestException("Search query must contain 2 to 80 characters");
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
      throw new BadRequestException("Search limit must be between 1 and 50");
    }
    const parsed = z.array(footballCatalogEntityTypeSchema).min(1).max(3).safeParse(requestedTypes);
    if (!parsed.success) throw new BadRequestException("Invalid football catalog entity type");
    const types = parsed.data;
    const cursor =
      input.cursor !== undefined ? readCursor(input.cursor, query, types, limit) : null;
    const pending =
      cursor?.pending ?? types.map((kind) => ({ kind, offset: 0, source: undefined }));
    const pages = await Promise.allSettled(
      pending.map(({ kind, offset, source }) =>
        this.entities.list(kind, {
          page: 1,
          perPage: limit,
          query,
          ...(source && { offset, source }),
        }),
      ),
    );
    const unavailableTypes = cursor?.unavailable ?? [];
    const groups = pages.flatMap((page, index) => {
      const { kind, offset } = pending[index]!;
      if (page.status === "rejected") {
        unavailableTypes.push(kind);
        return [];
      }
      return [{ kind, offset, used: 0, ...page.value }];
    });
    // A failed continuation must be retryable with the exact same cursor. Never
    // advance successful categories past entries the client hasn't received.
    if (
      pages.some((page) => page.status === "rejected") &&
      (cursor || !groups.some((group) => group.data.length))
    ) {
      this.logger.warn({ operation: "football_catalog_incomplete", unavailableTypes });
      throw new ServiceUnavailableException("Football catalog is temporarily unavailable");
    }
    const messages = [
      ...new Set(groups.flatMap((group) => (group.message ? [group.message] : []))),
    ];
    const data: FootballCatalogItem[] = [];
    // Carry both each group's consumed count and the next turn. A single global
    // page number would skip rows whenever a group runs out or limit < type count.
    const queue = groups.filter((group) => group.data.length > 0);
    while (queue.length && data.length < limit) {
      const group = queue.shift()!;
      data.push(group.data[group.used++]!);
      if (group.used < group.data.length) queue.push(group);
    }
    const next = [
      ...queue,
      ...groups.filter(
        (group) => group.used === group.data.length && group.hasMore && group.used > 0,
      ),
    ].map(({ kind, offset, used, source }) => ({
      kind,
      offset: offset + used,
      source: source ?? "saved",
    }));
    const nextCursor = next.length
      ? Buffer.from(
          JSON.stringify({ query, types, limit, pending: next, unavailable: unavailableTypes }),
        ).toString("base64url")
      : null;
    const response = footballCatalogResponseSchema.parse({
      data,
      generatedAt: new Date().toISOString(),
      query,
      nextCursor,
      unavailableTypes,
      message: messages.length ? messages.join(" · ") : null,
    });
    this.logger.log({
      durationMs: Number((performance.now() - startedAt).toFixed(2)),
      operation: "football_catalog",
      provider: "api-football",
      resultCount: response.data.length,
      types,
      unavailableTypes,
      hasMore: !!nextCursor,
    });
    return response;
  }
}
