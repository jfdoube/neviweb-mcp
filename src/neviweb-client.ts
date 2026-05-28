import {
  loadCachedSession,
  saveCachedSession,
  withCachedAuthLock,
} from "./session-store.js";

const BASE_URL = "https://neviweb.com/api";
const APP_VERSION = "2.38.2";
const DEFAULT_TIMEOUT_MS = 15_000;

interface NeviwebErrorBody {
  error?: { code?: string; data?: unknown };
}

export class NeviwebSessionLimitError extends Error {
  readonly code = "ACCSESSEXC";

  constructor(count?: number) {
    super(
      count === undefined
        ? "Neviweb session limit reached (max 5 concurrent sessions). Sign out of other Neviweb clients or wait for idle sessions to expire."
        : `Neviweb session limit reached (${count}/5 concurrent sessions). Sign out of other Neviweb clients or wait for idle sessions to expire.`,
    );
    this.name = "NeviwebSessionLimitError";
  }
}

export interface LoginResponse {
  user: {
    id: number;
    email: string;
    locale: string;
    format: { time: string; temperature: string; distance: string };
  };
  account: { id: number; interface: string; type: string };
  iat: number;
  session: string;
  refreshToken: string;
}

export interface Location {
  id: number;
  "account$id": number;
  name: string;
  postalCode: string;
  mode: string;
  icon: number;
  kwhCost: number;
  deviceListUpdate: string;
  modified: string;
  created: string;
}

export interface Device {
  id: number;
  identifier: string;
  name: string;
  family: string;
  "location$id": number;
  "parentDevice$id": number | null;
  sku: string;
  vendor: string;
}

function log(msg: string): void {
  process.stderr.write(`[neviweb-mcp] ${msg}\n`);
}

export class NeviwebClient {
  private sessionToken: string | null = null;
  private refreshToken: string | null = null;
  private accountId: number | null = null;
  private authInFlight: Promise<void> | null = null;
  private cacheLoaded = false;

  private get email(): string | undefined {
    return process.env.NEVIWEB_EMAIL;
  }

  private assertApiPayload(data: unknown, context: string): void {
    if (!data || typeof data !== "object") return;
    const body = data as NeviwebErrorBody;
    if (!body.error?.code) return;

    const code = body.error.code;
    const count =
      body.error.data &&
      typeof body.error.data === "object" &&
      "count" in body.error.data
        ? Number((body.error.data as { count: unknown }).count)
        : undefined;

    if (code === "ACCSESSEXC") {
      throw new NeviwebSessionLimitError(
        Number.isFinite(count) ? count : undefined,
      );
    }

    throw new Error(
      `Neviweb API error in ${context}: ${code}${
        body.error.data ? ` (${JSON.stringify(body.error.data)})` : ""
      }`,
    );
  }

  private async loadCachedTokens(): Promise<void> {
    if (this.cacheLoaded) return;
    this.cacheLoaded = true;

    const email = this.email;
    if (!email) return;

    const cached = await loadCachedSession(email);
    if (!cached) return;

    this.sessionToken = cached.session;
    this.refreshToken = cached.refreshToken;
    this.accountId = cached.accountId;

    log(
      `loaded cached session for account ${this.accountId ?? "unknown"}` +
        ` (session=${this.sessionToken ? "yes" : "no"}, refresh=${this.refreshToken ? "yes" : "no"})`,
    );
  }

  private async reloadCachedTokens(): Promise<void> {
    this.cacheLoaded = false;
    await this.loadCachedTokens();
  }

  private async persistTokens(): Promise<void> {
    const email = this.email;
    if (!email || (!this.sessionToken && !this.refreshToken)) return;

    await saveCachedSession({
      email,
      session: this.sessionToken,
      refreshToken: this.refreshToken,
      accountId: this.accountId,
    });
  }

  async login(): Promise<LoginResponse> {
    const email = process.env.NEVIWEB_EMAIL;
    const password = process.env.NEVIWEB_PASSWORD;

    if (!email || !password) {
      throw new Error(
        "NEVIWEB_EMAIL and NEVIWEB_PASSWORD must be set in environment variables",
      );
    }

    return withCachedAuthLock(async () => {
      await this.reloadCachedTokens();

      if (this.refreshToken) {
        try {
          await this.refreshInternal();
          if (this.sessionToken) {
            log(
              `login skipped; refreshed existing session for account ${this.accountId}`,
            );
            return this.buildLoginResponse(email);
          }
        } catch (err) {
          if (err instanceof NeviwebSessionLimitError) throw err;
          log(`refresh before login failed: ${(err as Error).message}`);
        }
      }

      return this.performLoginInternal(email, password);
    });
  }

  private buildLoginResponse(email: string): LoginResponse {
    return {
      user: {
        id: 0,
        email,
        locale: "",
        format: { time: "", temperature: "", distance: "" },
      },
      account: {
        id: this.accountId ?? 0,
        interface: "neviweb",
        type: "",
      },
      iat: 0,
      session: this.sessionToken ?? "",
      refreshToken: this.refreshToken ?? "",
    };
  }

  private async performLoginInternal(
    email: string,
    password: string,
  ): Promise<LoginResponse> {
    try {
      const res = await this.fetchWithTimeout(`${BASE_URL}/login`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "SWS-Requester": JSON.stringify({
            "web-app": { interface: "neviweb", "app-version": APP_VERSION },
          }),
        },
        body: JSON.stringify({
          username: email,
          password,
          interface: "neviweb",
          stayConnected: 1,
        }),
      });

      await this.assertOk(res);
      const data = (await res.json()) as LoginResponse;
      this.assertApiPayload(data, "login");

      this.sessionToken = data.session ?? null;
      this.refreshToken = data.refreshToken ?? null;
      this.accountId = data.account?.id ?? null;

      await this.persistTokens();

      log(
        `login ok for account ${this.accountId}` +
          ` (session=${this.sessionToken ? "yes" : "no"}, refresh=${this.refreshToken ? "yes" : "no"})`,
      );

      return data;
    } catch (err) {
      if (!(err instanceof NeviwebSessionLimitError)) throw err;

      log("session limit hit on login, attempting cached refresh recovery");
      await this.reloadCachedTokens();
      if (this.refreshToken) {
        await this.refreshInternal();
        if (this.sessionToken) {
          log(
            `recovered via cached refresh after session limit for account ${this.accountId}`,
          );
          return this.buildLoginResponse(email);
        }
      }

      throw err;
    }
  }

  private async refreshInternal(): Promise<void> {
    if (!this.refreshToken) {
      throw new Error("No refresh token available");
    }

    const res = await this.fetchWithTimeout(`${BASE_URL}/token/refresh`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "SWS-Requester": JSON.stringify({
          "web-app": { interface: "neviweb", "app-version": APP_VERSION },
        }),
        Cookie: `refreshToken=${this.refreshToken}`,
      },
      body: JSON.stringify({ refreshToken: this.refreshToken }),
    });

    if (!res.ok) {
      throw new Error(`token refresh returned ${res.status}`);
    }

    const data = (await res.json()) as {
      session?: string;
      refreshToken?: string;
      error?: { code?: string; data?: unknown };
    };
    this.assertApiPayload(data, "token/refresh");

    if (data.session) this.sessionToken = data.session;
    if (data.refreshToken) this.refreshToken = data.refreshToken;

    await this.persistTokens();
  }

  async refresh(): Promise<void> {
    const email = process.env.NEVIWEB_EMAIL;
    const password = process.env.NEVIWEB_PASSWORD;

    await withCachedAuthLock(async () => {
      await this.reloadCachedTokens();

      if (!this.refreshToken) {
        if (!email || !password) {
          throw new Error(
            "NEVIWEB_EMAIL and NEVIWEB_PASSWORD must be set in environment variables",
          );
        }
        await this.performLoginInternal(email, password);
        return;
      }

      try {
        await this.refreshInternal();
      } catch (err) {
        if (err instanceof NeviwebSessionLimitError) throw err;
        log(`token refresh failed, re-logging in: ${(err as Error).message}`);
        if (!email || !password) {
          throw new Error(
            "NEVIWEB_EMAIL and NEVIWEB_PASSWORD must be set in environment variables",
          );
        }
        await this.performLoginInternal(email, password);
      }
    });
  }

  private async authenticate(): Promise<void> {
    await this.loadCachedTokens();

    if (this.sessionToken) return;

    if (this.refreshToken) {
      try {
        await this.refresh();
        if (this.sessionToken) return;
      } catch (err) {
        if (err instanceof NeviwebSessionLimitError) throw err;
        log(`initial refresh failed: ${(err as Error).message}`);
      }
    }

    await this.login();
    if (!this.sessionToken) {
      throw new Error("Authentication failed: no session token after login");
    }
  }

  private async ensureAuthenticated(): Promise<void> {
    if (this.sessionToken) return;
    if (!this.authInFlight) {
      this.authInFlight = this.authenticate().finally(() => {
        this.authInFlight = null;
      });
    }
    await this.authInFlight;
  }

  private async doRefresh(): Promise<void> {
    if (!this.authInFlight) {
      this.authInFlight = this.refresh().finally(() => {
        this.authInFlight = null;
      });
    }
    await this.authInFlight;
  }

  private buildHeaders(
    extra: Record<string, string> = {},
  ): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "SWS-Requester": JSON.stringify({
        "web-app": { interface: "neviweb", "app-version": APP_VERSION },
      }),
      ...extra,
    };
    if (this.sessionToken) {
      headers["session-id"] = this.sessionToken;
      const cookieParts = [`session=${this.sessionToken}`];
      if (this.refreshToken) {
        cookieParts.unshift(`refreshToken=${this.refreshToken}`);
      }
      headers["Cookie"] = cookieParts.join("; ");
    }
    return headers;
  }

  private async assertOk(res: globalThis.Response): Promise<void> {
    if (!res.ok) {
      const text = await res.text().catch(() => res.statusText);
      const snippet = text.slice(0, 500);
      throw new Error(`Neviweb API error ${res.status}: ${snippet}`);
    }
  }

  private async fetchWithTimeout(
    url: string,
    options: RequestInit = {},
    timeoutMs: number = DEFAULT_TIMEOUT_MS,
  ): Promise<globalThis.Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  private async fetchWithRefresh(
    url: string,
    options: RequestInit = {},
  ): Promise<unknown> {
    await this.ensureAuthenticated();

    const callerHeaders = (options.headers as Record<string, string>) ?? {};
    let res = await this.fetchWithTimeout(url, {
      ...options,
      headers: this.buildHeaders(callerHeaders),
    });

    if (res.status === 401) {
      log(`401 on ${pathOf(url)}, refreshing session`);
      await this.doRefresh();
      res = await this.fetchWithTimeout(url, {
        ...options,
        headers: this.buildHeaders(callerHeaders),
      });
    }

    await this.assertOk(res);
    const raw = await res.text();
    if (!raw) return undefined;
    try {
      const parsed = JSON.parse(raw);
      this.assertApiPayload(parsed, pathOf(url));
      return parsed;
    } catch (e) {
      if (e instanceof NeviwebSessionLimitError) throw e;
      throw new Error(
        `Failed to parse JSON from ${pathOf(url)}: ${(e as Error).message}`,
      );
    }
  }

  async getAccountId(): Promise<number> {
    await this.ensureAuthenticated();
    if (!this.accountId) {
      throw new Error("Could not determine account ID after authentication");
    }
    return this.accountId;
  }

  async getLocations(accountId?: number): Promise<Location[]> {
    const id = accountId ?? (await this.getAccountId());
    const params = new URLSearchParams({ "account$id": String(id) });
    return this.fetchWithRefresh(
      `${BASE_URL}/locations?${params}`,
    ) as Promise<Location[]>;
  }

  async getDevices(locationId: number): Promise<Device[]> {
    const params = new URLSearchParams({ "location$id": String(locationId) });
    return this.fetchWithRefresh(
      `${BASE_URL}/devices?${params}`,
    ) as Promise<Device[]>;
  }

  async getDevice(deviceId: number): Promise<Device> {
    return this.fetchWithRefresh(
      `${BASE_URL}/devices/${deviceId}`,
    ) as Promise<Device>;
  }

  async updateLocation(
    locationId: number,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    return this.fetchWithRefresh(`${BASE_URL}/locations/${locationId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async updateDevice(
    deviceId: number,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    return this.fetchWithRefresh(`${BASE_URL}/devices/${deviceId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    });
  }

  async getDeviceAttributes(
    deviceId: number,
    attributes: string[],
  ): Promise<Record<string, unknown>> {
    if (attributes.length === 0) {
      throw new Error("getDeviceAttributes requires at least one attribute");
    }
    const params = new URLSearchParams({ attributes: attributes.join(",") });
    return this.fetchWithRefresh(
      `${BASE_URL}/device/${deviceId}/attribute?${params}`,
    ) as Promise<Record<string, unknown>>;
  }
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}
