import { HttpException, HttpStatus } from "@nestjs/common";

export class ResourceLimitException extends HttpException {
  constructor(readonly code: "FAVORITES_FULL" | "MATCH_FOLLOWS_FULL") {
    super(
      code === "FAVORITES_FULL" ? "Favorite limit reached" : "Match follow limit reached",
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
