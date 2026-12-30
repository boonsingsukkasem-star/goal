import { BadRequestException } from "@nestjs/common";

export function assertPositiveId(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new BadRequestException(`${name} must be a positive safe integer`);
  }
}
