import { afterEach, expect, it, vi } from "vitest";

vi.mock("astro:middleware", () => ({ defineMiddleware: (handler: unknown) => handler }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it.each(["https://frontend.test", "https://other.test", null])(
  "forwards the browser origin %s unchanged for the operator guard",
  async (origin) => {
    vi.stubEnv("BACKEND_URL", "https://backend.test");
    const { onRequest } = await import("./middleware");
    const url = new URL("https://frontend.test/api/v1/operator/2/verify");
    const request = new Request(url, {
      method: "POST",
      headers: origin ? { origin } : {},
      body: "{}",
    });
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        Response.json(
          { data: { ok: true } },
          { headers: { "Set-Cookie": "operator_session_2=fixture; HttpOnly; Secure" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);
    const response = await onRequest(
      { url, request, clientAddress: "127.0.0.1" } as Parameters<typeof onRequest>[0],
      vi.fn(),
    );
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("origin")).toBe(origin);
    expect(response?.headers.get("set-cookie")).toContain("operator_session_2=fixture");
  },
);
