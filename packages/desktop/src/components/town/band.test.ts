import { afterEach, describe, expect, it } from "vitest";
import { isBandMate, myTownBand, setMyTownBand } from "./band";

afterEach(() => setMyTownBand(null));

describe("the player's band in the Town", () => {
  it("tells a band-mate by the band's id", () => {
    setMyTownBand({ id: "owls", tag: "OWL" });
    expect(isBandMate({ id: "owls", tag: "OWL" })).toBe(true);
    // A tag renamed a ticket ago is still the same band.
    expect(isBandMate({ id: "owls", tag: "OW2" })).toBe(true);
    expect(isBandMate({ id: "larks", tag: "OWL" })).toBe(false);
    expect(isBandMate(null)).toBe(false);
    expect(isBandMate(undefined)).toBe(false);
  });

  it("has no band-mates without a band", () => {
    expect(myTownBand()).toBeNull();
    expect(isBandMate({ id: "owls", tag: "OWL" })).toBe(false);
    expect(isBandMate(null)).toBe(false);
  });

  it("keeps the same band object while nothing changed", () => {
    const first = { id: "owls", tag: "OWL" };
    setMyTownBand(first);
    setMyTownBand({ id: "owls", tag: "OWL" });
    expect(myTownBand()).toBe(first);
    setMyTownBand({ id: "owls", tag: "OW2" });
    expect(myTownBand()).toEqual({ id: "owls", tag: "OW2" });
    setMyTownBand(undefined);
    expect(myTownBand()).toBeNull();
  });
});
