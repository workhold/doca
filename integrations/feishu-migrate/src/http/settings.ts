import type {
  PluginCredentialServiceV1,
  PluginDatabaseServiceV1,
} from "@smartdoca/plugin-sdk/storage";
import type { MigrationRoute } from "../routes.js";
import { FeishuClient } from "../feishu/client.js";

export class MigrationCredentials {
  constructor(
    private readonly db: PluginDatabaseServiceV1,
    private readonly credentials: PluginCredentialServiceV1,
  ) {}

  private async id(key: string): Promise<string | undefined> {
    const [row] = await this.db.select("migrate_setting", {
      where: [{ column: "setting_key", operator: "=", value: key }],
    });
    return typeof row?.setting_value === "string"
      ? row.setting_value
      : undefined;
  }

  private async value(key: string): Promise<string | undefined> {
    const id = await this.id(key);
    return id ? (await this.credentials.get(id))?.value : undefined;
  }

  private async save(key: string, value: string): Promise<void> {
    const id = await this.id(key);
    const current = id ? await this.credentials.inspect(id) : null;
    if (current) {
      await this.credentials.update({
        id: current.id,
        expectedRevision: current.revision,
        value,
      });
      return;
    }
    const created = await this.credentials.create({ value });
    const now = new Date().toISOString();
    try {
      if (id) {
        const changed = await this.db.update(
          "migrate_setting",
          { setting_value: created.id, update_time: now },
          [
            { column: "setting_key", operator: "=", value: key },
            { column: "setting_value", operator: "=", value: id },
          ],
        );
        if (changed !== 1) throw new Error("凭证已被其他管理员更新");
      } else {
        await this.db.insert("migrate_setting", [
          {
            migrate_setting_id: crypto.randomUUID(),
            setting_key: key,
            setting_value: created.id,
            create_time: now,
            update_time: now,
          },
        ]);
      }
    } catch (error) {
      await this.credentials
        .remove({ id: created.id, expectedRevision: created.revision })
        .catch(() => {});
      throw error;
    }
  }

  /** Removes a stored credential reference; an orphan host credential is harmless. */
  private async clear(key: string): Promise<void> {
    const id = await this.id(key);
    if (!id) return;
    await this.db.remove("migrate_setting", [
      { column: "setting_key", operator: "=", value: key },
    ]);
    const current = await this.credentials.inspect(id).catch(() => null);
    if (current)
      await this.credentials
        .remove({ id: current.id, expectedRevision: current.revision })
        .catch(() => {});
  }

  async clearUserToken(): Promise<void> {
    await this.clear("feishu_user_token_credential_id");
  }

  /** Per-user keys; credentials are never shared between Doca users. */
  private actorKey(kind: string, actorId: string): string {
    return `feishu_${kind}:${actorId}`;
  }

  async userTokenFor(actorId: string): Promise<string | undefined> {
    return this.value(this.actorKey("user_token_credential_id", actorId));
  }

  async saveUserTokenFor(actorId: string, value: string): Promise<void> {
    await this.save(this.actorKey("user_token_credential_id", actorId), value);
  }

  async clearUserTokenFor(actorId: string): Promise<void> {
    await this.clear(this.actorKey("user_token_credential_id", actorId));
  }

  async docaCookieFor(actorId: string): Promise<string | undefined> {
    return this.value(this.actorKey("doca_session_credential_id", actorId));
  }

  async saveDocaCookieFor(actorId: string, value: string): Promise<void> {
    await this.save(this.actorKey("doca_session_credential_id", actorId), value);
  }

  async appIdFor(actorId: string): Promise<string | undefined> {
    return this.id(this.actorKey("app_id", actorId));
  }

  async saveAppIdFor(actorId: string, value: string): Promise<void> {
    await this.savePlain(this.actorKey("app_id", actorId), value);
  }

  async appSecretFor(actorId: string): Promise<string | undefined> {
    return this.value(this.actorKey("app_secret_credential_id", actorId));
  }

  async saveAppSecretFor(actorId: string, value: string): Promise<void> {
    await this.save(this.actorKey("app_secret_credential_id", actorId), value);
  }

  async feishuAccessTokenFor(actorId: string): Promise<string | undefined> {
    const [appId, secret] = await Promise.all([
      this.appIdFor(actorId),
      this.appSecretFor(actorId),
    ]);
    if (appId && secret) {
      const now = Date.now();
      if (
        this.appToken &&
        this.appToken.appId === appId &&
        this.appToken.secret === secret &&
        this.appToken.expiresAt > now
      )
        return this.appToken.token;
      try {
        const result = await this.tenantToken(appId, secret);
        this.appToken = {
          token: result.token,
          appId,
          secret,
          expiresAt: now + Math.max(result.expire - 60, 60) * 1000,
        };
        return this.appToken.token;
      } catch {
        const fallback = await this.userTokenFor(actorId);
        if (fallback) return fallback;
        throw new Error("当前用户的飞书应用凭证换取 tenant token 失败");
      }
    }
    return this.userTokenFor(actorId);
  }

  /** Stores a one-off caller session for a job; never exposed to the page. */
  async createSession(value: string): Promise<string> {
    const created = await this.credentials.create({ value });
    return created.id;
  }

  async refreshSession(id: string, value: string): Promise<void> {
    const current = await this.credentials.inspect(id);
    if (!current) throw new Error("找不到任务绑定的会话凭证");
    await this.credentials.update({ id, value, expectedRevision: current.revision });
  }

  sessionValue(id: string): Promise<string | undefined> {
    return this.credentials.get(id).then((found) => found?.value);
  }

  feishuToken(): Promise<string | undefined> {
    return this.value("feishu_user_token_credential_id");
  }

  async appId(): Promise<string | undefined> {
    return this.id("feishu_app_id");
  }

  appSecret(): Promise<string | undefined> {
    return this.value("feishu_app_secret_credential_id");
  }

  private async savePlain(key: string, value: string): Promise<void> {
    const now = new Date().toISOString();
    const id = await this.id(key);
    if (id)
      await this.db.update(
        "migrate_setting",
        { setting_value: value, update_time: now },
        [{ column: "setting_key", operator: "=", value: key }],
      );
    else
      await this.db.insert("migrate_setting", [
        {
          migrate_setting_id: crypto.randomUUID(),
          setting_key: key,
          setting_value: value,
          create_time: now,
          update_time: now,
        },
      ]);
  }

  private appToken?: {
    token: string;
    expiresAt: number;
    appId: string;
    secret: string;
  };

  private userTokenValidity = new Map<string, { valid: boolean; until: number }>();

  /** Ignore a stale optional fallback token instead of turning it into a task-blocking 401. */
  private async usableUserToken(token: string | undefined): Promise<string | undefined> {
    if (!token) return undefined;
    const cached = this.userTokenValidity.get(token);
    if (cached && cached.until > Date.now()) return cached.valid ? token : undefined;
    try {
      await new FeishuClient(token).verifyToken();
      this.userTokenValidity.set(token, { valid: true, until: Date.now() + 5 * 60_000 });
      return token;
    } catch {
      // Cache the rejection briefly so a stale fallback does not add an
      // upstream request to every worker pass.
      this.userTokenValidity.set(token, { valid: false, until: Date.now() + 60_000 });
      return undefined;
    }
  }

  private async tenantToken(
    appId: string,
    secret: string,
  ): Promise<{ token: string; expire: number }> {
    const response = await fetch(
      "https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app_id: appId, app_secret: secret }),
        signal: AbortSignal.timeout(15_000),
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      code?: number;
      msg?: string;
      tenant_access_token?: string;
      expire?: number;
    } | null;
    if (!response.ok || payload?.code !== 0 || !payload.tenant_access_token)
      throw new Error(`飞书应用凭证换取 tenant token 失败：${payload?.msg ?? response.status}`);
    return {
      token: payload.tenant_access_token,
      expire: Math.max(payload.expire ?? 7200, 60),
    };
  }

  /** Prefers app credentials (tenant token), falls back to the saved user token. */
  async feishuAccessToken(): Promise<string | undefined> {
    const [appId, secret] = await Promise.all([
      this.appId(),
      this.appSecret(),
    ]);
    if (appId && secret) {
      const now = Date.now();
      if (
        this.appToken &&
        this.appToken.appId === appId &&
        this.appToken.secret === secret &&
        this.appToken.expiresAt > now
      )
        return this.appToken.token;
      try {
        const result = await this.tenantToken(appId, secret);
        this.appToken = {
          token: result.token,
          appId,
          secret,
          expiresAt: now + Math.max(result.expire - 60, 60) * 1000,
        };
        return this.appToken.token;
      } catch (error) {
        // A stale/misconfigured app credential must not make a valid saved
        // user token unusable; document reads can still run as that user.
        const fallback = await this.feishuToken();
        if (fallback) return fallback;
        throw error;
      }
    }
    return this.feishuToken();
  }
  docaCookie(): Promise<string | undefined> {
    return this.value("doca_session_credential_id");
  }

  private libraryKey(libraryId: string, kind: string): string {
    return `feishu_library_${libraryId}_${kind}`;
  }

  async libraryAppId(libraryId: string): Promise<string | undefined> {
    return this.id(this.libraryKey(libraryId, "app_id"));
  }

  async libraryAppSecret(libraryId: string): Promise<string | undefined> {
    return this.value(this.libraryKey(libraryId, "app_secret_credential_id"));
  }

  async libraryUserToken(libraryId: string): Promise<string | undefined> {
    return this.value(this.libraryKey(libraryId, "user_token_credential_id"));
  }

  async clearLibraryUserToken(libraryId: string): Promise<void> {
    await this.clear(this.libraryKey(libraryId, "user_token_credential_id"));
  }

  async hasLibraryCredentials(libraryId: string): Promise<boolean> {
    // Only inspect the plugin setting references here. Calling host
    // credentials.get() for a presence check adds namespace-locked
    // transactions on every worker advance.
    const appId = await this.id(this.libraryKey(libraryId, "app_id"));
    const secretRef = await this.id(
      this.libraryKey(libraryId, "app_secret_credential_id"),
    );
    const userRef = await this.id(
      this.libraryKey(libraryId, "user_token_credential_id"),
    );
    return !!((appId && secretRef) || userRef);
  }

  /** One serialized host-credential read for task/scan credential use. */
  async libraryAuth(libraryId: string): Promise<
    | {
        feishuToken?: string;
        userToken?: string;
        appId?: string;
        appSecret?: string;
      }
    | undefined
  > {
    const appId = await this.libraryAppId(libraryId);
    const appSecret = await this.libraryAppSecret(libraryId);
    const rawUserToken = await this.libraryUserToken(libraryId);
    // Only validate a fallback token when App credentials are the primary
    // identity. User-token-only installations keep their existing behavior.
    const userToken = appId && appSecret
      ? await this.usableUserToken(rawUserToken)
      : rawUserToken;
    if (!appId && !appSecret && !userToken) return undefined;
    let feishuToken = userToken;
    if (appId && appSecret) {
      const now = Date.now();
      if (
        this.appToken &&
        this.appToken.appId === appId &&
        this.appToken.secret === appSecret &&
        this.appToken.expiresAt > now
      ) {
        feishuToken = this.appToken.token;
      } else {
        try {
          const result = await this.tenantToken(appId, appSecret);
          this.appToken = {
            token: result.token,
            appId,
            secret: appSecret,
            expiresAt: now + Math.max(result.expire - 60, 60) * 1000,
          };
          feishuToken = this.appToken.token;
        } catch (error) {
          if (!userToken) throw error;
          feishuToken = userToken;
        }
      }
    }
    return { feishuToken, userToken, appId, appSecret };
  }

  async feishuAccessTokenForLibrary(libraryId: string): Promise<string | undefined> {
    return (await this.libraryAuth(libraryId))?.feishuToken;
  }

  async librarySettings(libraryId: string) {
    // Host credentials.get() runs a transaction that locks the plugin
    // namespace row. Avoid sending several of those in parallel from the
    // settings page; serialize them so a slow credential backend cannot turn
    // into a burst of lock waits / unavailable errors.
    const appId = await this.libraryAppId(libraryId);
    const appSecret = await this.libraryAppSecret(libraryId);
    const feishu = await this.libraryUserToken(libraryId);
    return {
      feishuTokenConfigured: !!feishu,
      appId: appId ?? "",
      appIdConfigured: !!appId,
      appSecretConfigured: !!appSecret,
      feishuAuthMode: appId && appSecret ? "app" : "user",
    };
  }

  async saveLibrarySettings(libraryId: string, input: unknown): Promise<void> {
    const fields =
      input && typeof input === "object"
        ? (input as Record<string, unknown>)
        : {};
    const feishu =
      typeof fields.feishuUserToken === "string"
        ? fields.feishuUserToken.trim()
        : "";
    const appId =
      typeof fields.appId === "string" ? fields.appId.trim() : "";
    const appSecret =
      typeof fields.appSecret === "string" ? fields.appSecret.trim() : "";
    if (
      (!feishu && !appId && !appSecret &&
        fields.clearFeishuUserToken !== true) ||
      [feishu, appId, appSecret].some(
        (value) => value && !/^[\x21-\x7e]{1,4096}$/.test(value),
      )
    )
      throw new Error("请填写有效的凭证值，不要包含 Cookie 名称或请求头");
    if (fields.clearFeishuUserToken === true)
      await this.clearLibraryUserToken(libraryId);
    else if (feishu)
      await this.save(
        this.libraryKey(libraryId, "user_token_credential_id"),
        feishu,
      );
    if (appId)
      await this.savePlain(this.libraryKey(libraryId, "app_id"), appId);
    if (appSecret)
      await this.save(
        this.libraryKey(libraryId, "app_secret_credential_id"),
        appSecret,
      );
  }

  /** Ask tenant admins to approve all still-unapproved scopes of this app version. */
  async applyLibraryScopes(libraryId: string): Promise<{ ok: true; message?: string }> {
    const [appId, secret] = await Promise.all([
      this.libraryAppId(libraryId),
      this.libraryAppSecret(libraryId),
    ]);
    if (!appId || !secret)
      throw new Error("请先配置飞书 App ID 和 App Secret");
    const { token } = await this.tenantToken(appId, secret);
    const response = await fetch(
      "https://open.feishu.cn/open-apis/application/v6/scopes/apply",
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15_000),
      },
    );
    const payload = (await response.json().catch(() => null)) as {
      code?: number;
      msg?: string;
    } | null;
    if (response.ok && payload?.code === 0) return { ok: true };
    const code = payload?.code;
    const messages: Record<number, string> = {
      212001: "应用剩余未授权权限为高敏权限，无法自动申请，请在飞书后台处理",
      212002: "当前应用没有待申请的权限",
      212003: "该应用当前版本的权限申请次数已超过上限",
      212004: "该应用当前版本已有重复权限申请",
    };
    if (code === 212002) return { ok: true, message: messages[code] };
    throw new Error(
      messages[code ?? -1] ??
        `申请权限失败：${payload?.msg ?? `HTTP ${response.status}`}`,
    );
  }

  async testLibrarySettings(libraryId: string, input: unknown) {
    const fields =
      input && typeof input === "object"
        ? (input as Record<string, unknown>)
        : {};
    const text = (value: unknown): string =>
      typeof value === "string" ? value.trim() : "";
    const savedAppId = await this.libraryAppId(libraryId);
    const savedSecret = await this.libraryAppSecret(libraryId);
    const savedUser = await this.libraryUserToken(libraryId);
    const appId = text(fields.appId) || savedAppId;
    const secret = text(fields.appSecret) || savedSecret;
    const userToken = text(fields.feishuUserToken) || savedUser;
    const checks: {
      id: string;
      label: string;
      status: "ok" | "failed" | "skipped" | "warning";
      message: string;
      expiresAt?: string;
      principal?: string;
    }[] = [];
    let tenantToken: string | undefined;
    if (!appId && !secret)
      checks.push({ id: "app", label: "飞书应用凭证", status: "skipped", message: "未配置 App ID / App Secret" });
    else if (!appId || !secret)
      checks.push({ id: "app", label: "飞书应用凭证", status: "failed", message: "App ID 与 App Secret 必须同时配置" });
    else
      try {
        const result = await this.tenantToken(appId, secret);
        tenantToken = result.token;
        checks.push({ id: "app", label: "飞书应用凭证", status: "ok", message: `tenant token 获取成功，${result.expire} 秒后过期。`, expiresAt: new Date(Date.now() + result.expire * 1000).toISOString() });
      } catch (error) {
        checks.push({ id: "app", label: "飞书应用凭证", status: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    let userOpenId: string | undefined;
    if (!userToken)
      checks.push({ id: "user", label: "user_access_token", status: "skipped", message: "未配置 user_access_token" });
    else
      try {
        const user = await new FeishuClient(userToken).verifyToken();
        userOpenId = user.openId;
        checks.push({ id: "user", label: "user_access_token", status: "ok", message: "调用 user_info 成功，token 当前有效；飞书未返回过期时间。", ...(user.name ? { principal: user.name } : {}) });
      } catch (error) {
        checks.push({ id: "user", label: "user_access_token", status: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    if (tenantToken)
      try {
        const contacts = await new FeishuClient(tenantToken, {
          ...(userToken ? { fallbackAccessToken: userToken } : {}),
        }).probeContact(3);
        checks.push({ id: "contact", label: "通讯录读取", status: contacts.count > 0 ? "ok" : "warning", message: contacts.count > 0 ? `应用凭证可读取通讯录，样本 ${contacts.count} 人。` : "应用凭证可调用通讯录接口，但未返回可读人员。", ...(contacts.names.length > 0 ? { principal: contacts.names.join("、") } : {}) });
      } catch (error) {
        checks.push({ id: "contact", label: "通讯录读取", status: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    else if (userToken && userOpenId)
      try {
        const name = await new FeishuClient(userToken).getUserName(userOpenId);
        checks.push({ id: "contact", label: "通讯录读取", status: name ? "ok" : "warning", message: name ? "user_access_token 可读取当前用户通讯录信息。" : "通讯录接口未返回姓名，可能是权限或字段不可见。", ...(name ? { principal: name } : {}) });
      } catch (error) {
        checks.push({ id: "contact", label: "通讯录读取", status: "failed", message: error instanceof Error ? error.message : String(error) });
      }
    else
      checks.push({ id: "contact", label: "通讯录读取", status: "skipped", message: "没有可用于通讯录测试的有效凭证" });
    return { checkedAt: new Date().toISOString(), checks };
  }

  routes(): MigrationRoute[] {
    return [
      {
        method: "GET",
        path: "/settings",
        admin: true,
        handle: async (_request, response) => {
          const [feishu, doca, appId, appSecret] = await Promise.all([
            this.feishuToken(),
            this.docaCookie(),
            this.appId(),
            this.appSecret(),
          ]);
          response.status(200).json({
            feishuTokenConfigured: !!feishu,
            docaSessionConfigured: !!doca,
            appId: appId ?? "",
            appIdConfigured: !!appId,
            appSecretConfigured: !!appSecret,
            feishuAuthMode: appId && appSecret ? "app" : "user",
          });
        },
      },
      {
        method: "PUT",
        path: "/settings",
        admin: true,
        handle: async (request, response) => {
          const body = request.body;
          const fields =
            body && typeof body === "object"
              ? (body as Record<string, unknown>)
              : {};
          const feishu =
            typeof fields.feishuUserToken === "string"
              ? fields.feishuUserToken.trim()
              : "";
          const doca =
            typeof fields.docaSessionCookie === "string"
              ? fields.docaSessionCookie.trim()
              : "";
          const appId =
            typeof fields.appId === "string" ? fields.appId.trim() : "";
          const appSecret =
            typeof fields.appSecret === "string"
              ? fields.appSecret.trim()
              : "";
          if (
            (!feishu && !doca && !appId && !appSecret &&
              fields.clearFeishuUserToken !== true) ||
            [feishu, doca, appId, appSecret].some(
              (value) => value && !/^[\x21-\x7e]{1,4096}$/.test(value),
            )
          ) {
            response.status(400).json({
              message: "请填写有效的凭证值，不要包含 Cookie 名称或请求头",
            });
            return;
          }
          if (fields.clearFeishuUserToken === true)
            await this.clearUserToken();
          else if (feishu)
            await this.save("feishu_user_token_credential_id", feishu);
          if (doca) await this.save("doca_session_credential_id", doca);
          if (appId) await this.savePlain("feishu_app_id", appId);
          if (appSecret)
            await this.save("feishu_app_secret_credential_id", appSecret);
          response.status(200).json({ ok: true });
        },
      },
      {
        method: "POST",
        path: "/settings/test",
        admin: true,
        handle: async (request, response) => {
          const body = request.body;
          const fields =
            body && typeof body === "object"
              ? (body as Record<string, unknown>)
              : {};
          const text = (value: unknown): string =>
            typeof value === "string" ? value.trim() : "";
          const [savedAppId, savedSecret, savedUser] = await Promise.all([
            this.appId(),
            this.appSecret(),
            this.feishuToken(),
          ]);
          const appId = text(fields.appId) || savedAppId;
          const secret = text(fields.appSecret) || savedSecret;
          const userToken = text(fields.feishuUserToken) || savedUser;
          const checks: {
            id: string;
            label: string;
            status: "ok" | "failed" | "skipped" | "warning";
            message: string;
            expiresAt?: string;
            principal?: string;
          }[] = [];
          let tenantToken: string | undefined;
          if (!appId && !secret)
            checks.push({
              id: "app",
              label: "飞书应用凭证",
              status: "skipped",
              message: "未配置 App ID / App Secret",
            });
          else if (!appId || !secret)
            checks.push({
              id: "app",
              label: "飞书应用凭证",
              status: "failed",
              message: "App ID 与 App Secret 必须同时配置",
            });
          else
            try {
              const result = await this.tenantToken(appId, secret);
              tenantToken = result.token;
              checks.push({
                id: "app",
                label: "飞书应用凭证",
                status: "ok",
                message: `tenant token 获取成功，${result.expire} 秒后过期。`,
                expiresAt: new Date(Date.now() + result.expire * 1000).toISOString(),
              });
            } catch (error) {
              checks.push({
                id: "app",
                label: "飞书应用凭证",
                status: "failed",
                message: error instanceof Error ? error.message : String(error),
              });
            }

          let userPrincipal: string | undefined;
          let userOpenId: string | undefined;
          if (!userToken)
            checks.push({
              id: "user",
              label: "user_access_token",
              status: "skipped",
              message: "未配置 user_access_token",
            });
          else
            try {
              const user = await new FeishuClient(userToken).verifyToken();
              userPrincipal = user.name;
              userOpenId = user.openId;
              checks.push({
                id: "user",
                label: "user_access_token",
                status: "ok",
                message: "调用 user_info 成功，token 当前有效；飞书未返回过期时间。",
                ...(userPrincipal ? { principal: userPrincipal } : {}),
              });
            } catch (error) {
              checks.push({
                id: "user",
                label: "user_access_token",
                status: "failed",
                message: error instanceof Error ? error.message : String(error),
              });
            }

          if (tenantToken)
            try {
              const contacts = await new FeishuClient(tenantToken, {
                ...(userToken ? { fallbackAccessToken: userToken } : {}),
              }).probeContact(3);
              checks.push({
                id: "contact",
                label: "通讯录读取",
                status: contacts.count > 0 ? "ok" : "warning",
                message:
                  contacts.count > 0
                    ? `应用凭证可读取通讯录，样本 ${contacts.count} 人。`
                    : "应用凭证可调用通讯录接口，但未返回可读人员。",
                ...(contacts.names.length > 0
                  ? { principal: contacts.names.join("、") }
                  : {}),
              });
            } catch (error) {
              checks.push({
                id: "contact",
                label: "通讯录读取",
                status: "failed",
                message: error instanceof Error ? error.message : String(error),
              });
            }
          else if (userToken && userOpenId)
            try {
              const name = await new FeishuClient(userToken).getUserName(userOpenId);
              checks.push({
                id: "contact",
                label: "通讯录读取",
                status: name ? "ok" : "warning",
                message: name
                  ? "user_access_token 可读取当前用户通讯录信息。"
                  : "通讯录接口未返回姓名，可能是权限或字段不可见。",
                ...(name ? { principal: name } : {}),
              });
            } catch (error) {
              checks.push({
                id: "contact",
                label: "通讯录读取",
                status: "failed",
                message: error instanceof Error ? error.message : String(error),
              });
            }
          else
            checks.push({
              id: "contact",
              label: "通讯录读取",
              status: "skipped",
              message: "没有可用于通讯录测试的有效凭证",
            });

          response.status(200).json({
            checkedAt: new Date().toISOString(),
            checks,
          });
        },
      },
    ];
  }
}
