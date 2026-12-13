import { describe, expect, it } from "vitest";
import { isTransientDbError, waitForDatabase } from "../src/db/client.ts";

const err = (code: string) => Object.assign(new Error(code), { code });

describe("waitForDatabase", () => {
  it("retries transient errors until the database answers", async () => {
    let calls = 0;
    const logs: string[] = [];
    await waitForDatabase(
      async () => {
        calls++;
        if (calls < 3) throw err(calls === 1 ? "ECONNREFUSED" : "57P03");
      },
      { delayMs: 1, log: (m) => logs.push(m) },
    );
    expect(calls).toBe(3);
    expect(logs).toHaveLength(2);
    expect(logs[0]).toContain("ECONNREFUSED");
  });

  it("fails at once on a wrong password or missing database", async () => {
    let calls = 0;
    const ping = async () => {
      calls++;
      throw err("28P01");
    };
    await expect(waitForDatabase(ping, { delayMs: 1 })).rejects.toThrow("28P01");
    expect(calls).toBe(1);
  });

  it("gives up after the last attempt", async () => {
    let calls = 0;
    const ping = async () => {
      calls++;
      throw err("ECONNREFUSED");
    };
    await expect(waitForDatabase(ping, { attempts: 4, delayMs: 1 })).rejects.toThrow("ECONNREFUSED");
    expect(calls).toBe(4);
  });

  it("classifies errors", () => {
    expect(isTransientDbError(err("ENOTFOUND"))).toBe(true);
    expect(isTransientDbError(err("3D000"))).toBe(false);
    expect(isTransientDbError(new Error("x"))).toBe(false);
    expect(isTransientDbError(null)).toBe(false);
  });
});
