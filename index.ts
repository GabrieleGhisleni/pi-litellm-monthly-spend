import { getAgentDir, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Input, truncateToWidth } from "@earendil-works/pi-tui";
import { randomUUID } from "node:crypto";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";


const WIDGET = "vibecoding-spend";
const REFRESH_MS = 5 * 60_000;
const currency = new Intl.NumberFormat("it-IT", { style: "currency", currency: "USD" });

class SpendError extends Error {}

type KeyInfo = { info?: { user_id?: unknown } };
type Activity = { metadata?: { total_spend?: unknown } };

type Config = { origin: string; apiKey: string };

function gatewayOrigin(value: string): string {
  const url = URL.parse(value.trim());
  if (!url || url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
    throw new SpendError("Inserisci un’origine HTTPS senza percorsi o credenziali");
  }
  return url.origin;
}

function validKey(value: unknown): value is string {
  return typeof value === "string" && /^[!-~]+$/.test(value);
}

async function loadConfig(path: string): Promise<Config | undefined> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  const value = JSON.parse(raw) as Partial<Config> | null;
  if (typeof value?.origin !== "string" || !validKey(value.apiKey)) {
    throw new SpendError("Configurazione non valida");
  }
  return { origin: gatewayOrigin(value.origin), apiKey: value.apiKey };
}

async function saveConfig(path: string, config: Config) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temp, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

function promptKey(ctx: ExtensionContext): Promise<string | undefined> {
  return ctx.ui.custom<string | undefined>((tui, theme, _keys, done) => {
    const input = new Input();
    const finish = (value?: string) => {
      input.setValue("");
      done(value);
    };
    input.onSubmit = finish;
    input.onEscape = () => finish();
    return {
      render(width) {
        if (width <= 0) return [];
        const mask = "•".repeat(Math.min(input.getValue().length, Math.max(0, width - 10)));
        return [
          truncateToWidth(theme.fg("accent", "Chiave API LiteLLM · Invio per salvare, Esc per annullare"), width),
          truncateToWidth(`Chiave: ${mask}`, width),
        ];
      },
      handleInput(data) {
        input.handleInput(data);
        tui.requestRender();
      },
      invalidate() {},
    };
  }, { blocked: { kind: "auth", message: "Chiave API LiteLLM" } });
}

async function get<T>(url: URL, key: string, signal: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 403) throw new SpendError("permessi insufficienti (403)");
    if (response.status === 401) throw new SpendError("credenziale non autorizzata (401)");
    throw new SpendError(`gateway HTTP ${response.status}`);
  }
  return (await response.json()) as T;
}

export default function (pi: ExtensionAPI) {
  const configPath = join(getAgentDir(), "vibecoding-spend.json");
  let config: Config | undefined;
  let configuring = false;
  let session: AbortController | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let inFlight = false;
  let last: { month: string; total: number } | undefined;

  let update: ((message: string, warning: boolean) => void) | undefined;

  function mount(ctx: ExtensionContext) {
    let message = "caricamento…";
    let warning = false;
    ctx.ui.setWidget(
      WIDGET,
      (tui, theme) => {
        update = (nextMessage, nextWarning) => {
          message = nextMessage;
          warning = nextWarning;
          tui.requestRender();
        };
        return {
          render(width) {
            if (width <= 0) return [];
            const label = theme.fg("accent", "Vibecoding · mese UTC: ");
            const value = theme.fg(warning ? "warning" : "muted", message);
            return [truncateToWidth(label + value, width)];
          },
          invalidate() {},
        };
      },
      { placement: "aboveEditor" },
    );
  }

  async function refresh() {
    const owner = session;
    if (!owner || inFlight || configuring || !config) return;
    const activeConfig = config;
    const { origin, apiKey: key } = activeConfig;
    inFlight = true;
    const end = new Date().toISOString().slice(0, 10);
    const month = end.slice(0, 7);
    const signal = AbortSignal.any([owner.signal, AbortSignal.timeout(10_000)]);
    try {
      const identity = await get<KeyInfo>(new URL("/key/info", origin), key, signal);
      const userId = identity?.info?.user_id;
      if (typeof userId !== "string" || !userId.trim()) {
        throw new SpendError("la chiave non identifica un utente");
      }
      const url = new URL("/user/daily/activity/aggregated", origin);
      url.search = new URLSearchParams({ user_id: userId, start_date: `${month}-01`, end_date: end }).toString();
      const activity = await get<Activity>(url, key, signal);
      const total = activity?.metadata?.total_spend;
      if (typeof total !== "number" || !Number.isFinite(total)) {
        throw new SpendError("totale utente assente nella risposta");
      }
      if (owner.signal.aborted || config !== activeConfig) return;
      last = { month, total };
      update?.(currency.format(total), false);
    } catch (error) {
      if (owner.signal.aborted || config !== activeConfig) return;
      const message = error instanceof SpendError ? error.message : "aggiornamento non riuscito";
      const cached = last?.month === month ? `${currency.format(last.total)} (non aggiornato) · ` : "";
      update?.(cached + message, true);
    } finally {
      if (session === owner) {
        inFlight = false;
        if (config !== activeConfig) void refresh();
      }
    }
  }

  async function setup(ctx: ExtensionContext) {
    const owner = session;
    if (!owner || configuring) return;
    configuring = true;
    try {
      const url = await ctx.ui.input("Origine HTTPS del gateway LiteLLM", config?.origin ?? "https://vibecoding.spaziodati.eu");
      if (url === undefined || owner.signal.aborted) return;
      const origin = gatewayOrigin(url);
      const apiKey = (await promptKey(ctx))?.trim();
      if (apiKey === undefined || owner.signal.aborted) return;
      if (!validKey(apiKey)) throw new SpendError("Chiave API mancante o non valida");
      const next = { origin, apiKey };
      await saveConfig(configPath, next);
      if (owner.signal.aborted) return;
      config = next;
      last = undefined;
      update?.("caricamento…", false);
    } catch (error) {
      if (!owner.signal.aborted) {
        ctx.ui.notify(error instanceof SpendError ? error.message : "Impossibile salvare la configurazione", "error");
      }
    } finally {
      if (session === owner) {
        configuring = false;
        if (config) void refresh();
        else update?.("configura con /vibecoding-spend setup", true);
      }
    }
  }

  pi.on("session_start", async (event, ctx) => {
    if (ctx.mode !== "tui") return;
    session = new AbortController();
    mount(ctx);
    try {
      config = await loadConfig(configPath);
    } catch {
      ctx.ui.notify("Configurazione Vibecoding non leggibile; usa /vibecoding-spend setup", "warning");
    }
    if (!config && event.reason === "startup") await setup(ctx);
    else if (!config) update?.("configura con /vibecoding-spend setup", true);
    void refresh();
    timer = setInterval(() => void refresh(), REFRESH_MS);
    timer.unref();
  });

  pi.on("session_shutdown", () => {
    session?.abort();
    session = undefined;
    clearInterval(timer);
    timer = undefined;
    inFlight = false;
    last = undefined;
    update = undefined;
    configuring = false;
    config = undefined;
  });

  pi.registerCommand("vibecoding-spend", {
    description: "Aggiorna il consumo mensile; aggiungi setup per configurare gateway e chiave",
    handler: async (args, ctx) => {
      if (ctx.mode !== "tui") return;
      if (args.trim() === "setup" || !config) await setup(ctx);
      else void refresh();
    },
  });
}
