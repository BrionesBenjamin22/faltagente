import { describe, expect, it } from "vitest";
import { ApiError } from "@/lib/http";
import { reservationErrorMessage } from "./reservation-error";

describe("reservation error feedback", () => {
  it("explains inconsistent data without suggesting that the operation succeeded", () => {
    const message = reservationErrorMessage(new ApiError(409, "RESERVATION_INCONSISTENT", "internal"));
    expect(message).toContain("no coincide");
    expect(message).toContain("Recargá el detalle");
    expect(message).not.toContain("internal");
  });
  it("explains why an expired match cannot be cancelled", () => {
    expect(reservationErrorMessage(new ApiError(409, "RESERVATION_NOT_CANCELLABLE", "internal"))).toContain("antes de que comience");
  });
  it("keeps server errors safe and actionable", () => {
    expect(reservationErrorMessage(new ApiError(500, "RESERVATION_INCONSISTENT", "database details"))).toBe("Lo sentimos! No pudimos recuperar su información. Intente nuevamente.");
  });
});
