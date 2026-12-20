import "./styles.css";
import { t, getLang, toggleLang } from "./i18n.js";
import * as t3 from "./t3.js";
import QRCode from "qrcode";

const app = document.getElementById("app");
const RING_R = 104;
const RING_C = 2 * Math.PI * RING_R;
const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

let pendingCode = null;
let ui = {
    view: "signin",
    tab: "dashboard",
    step: "email",
    email: "",
    error: "",
    busy: false,
    status: null,
    fetchedAt: 0,
    history: null,
    stats: null,
    confirmForget: false,
    tgCode: null,
  tgQr: null,
  tgUrl: null,
    tgCheckin: true,
    replacing: false,
};

function h(tag, attrs = {}, ...children) {
    const el = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
        if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
        else if (value === true) el.setAttribute(key, "");
        else if (value !== false && value != null) el.setAttribute(key, value);
    }
    for (const child of children.flat()) {
        if (child == null || child === false) continue;
        el.append(child.nodeType ? child : document.createTextNode(child));
    }
    return el;
}

function set(patch) {
    ui = { ...ui, ...patch };
    render();
}

const remaining = () => Math.max(0, (ui.status?.seconds_until_due ?? 0) - (Date.now() - ui.fetchedAt) / 1000);

function duration(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    return hours > 0 ? `${hours}${t("h")} ${minutes}${t("m")}` : `${minutes}${t("m")}`;
}

function totalSeconds() {
    const s = ui.status;
    return s ? (s.interval_hours + s.grace_hours) * 3600 : 1;
}

function ringClass() {
    if (ui.status?.state !== "ok") return "late";
    return remaining() / totalSeconds() < 0.25 ? "warn" : "";
}

function ringEl() {
    const late = ui.status?.state !== "ok";
    const frac = late ? 0 : remaining() / totalSeconds();
    const wrap = h("div", { class: `ring ${ringClass()}`, id: "ring" });
    wrap.innerHTML = `<svg viewBox="0 0 240 240" aria-hidden="true">
    <circle class="track" cx="120" cy="120" r="${RING_R}" fill="none" stroke-width="12"></circle>
    <circle class="arc" id="arc" cx="120" cy="120" r="${RING_R}" fill="none" stroke-width="12" stroke-linecap="round"
      stroke-dasharray="${RING_C}" stroke-dashoffset="${RING_C * (1 - frac)}"></circle></svg>
    <div class="center"><div class="big" id="ring-time"></div><div class="sub" id="ring-sub"></div></div>`;
    wrap.querySelector("#ring-time").textContent = late ? "0" : duration(remaining());
    wrap.querySelector("#ring-sub").textContent = late ? t("overdue") : t("left");
    return wrap;
}

function tickRing() {
    const ring = document.getElementById("ring");
    if (!ring || !ui.status) return;
    const late = ui.status.state !== "ok";
    const frac = late ? 0 : remaining() / totalSeconds();
    ring.className = `ring ${ringClass()}`;
    ring.querySelector("#arc").setAttribute("stroke-dashoffset", RING_C * (1 - frac));
    ring.querySelector("#ring-time").textContent = late ? "0" : duration(remaining());
}

setInterval(tickRing, 15000);

async function refreshStatus() {
    const status = await t3.status();
    set({ status, fetchedAt: Date.now() });
}

document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ui.view === "app" && ui.tab === "dashboard" && !ui.busy) {
        refreshStatus().catch(() => { });
    }
});

function header(authed) {
    const nav = authed && ui.view === "app"
        ? h("nav", { class: "tabs", "aria-label": "Sections" },
            ["dashboard", "history", "settings"].map((tab) =>
                h("button", {
                    class: "tab",
                    type: "button",
                    "aria-current": ui.tab === tab ? "page" : null,
                    onclick: () => { set({ tab, error: "" }); if (tab === "history") loadHistory(); },
                }, t(`tab${tab[0].toUpperCase()}${tab.slice(1)}`))))
        : null;
    return h("header", { class: "bar" },
        h("div", { class: "brand" },
            h("img", { src: "/logo.svg", alt: "" }),
            h("div", {}, h("h1", {}, "Salama Check"), h("p", { class: "mono" }, t("tag")))),
        nav,
        h("div", { class: "actions" },
            h("button", { class: "lang", type: "button", onclick: () => { toggleLang(); render(); } }, getLang() === "en" ? "Kiswahili" : "English"),
            authed ? h("button", { class: "ghost", type: "button", onclick: () => { t3.signOut(); set({ view: "signin", step: "email", status: null, history: null, tgCode: null, tab: "dashboard" }); } }, t("signOut")) : null),
    );
}

const footer = () => h("p", { class: "notice" }, t("notice"));

function signInView() {
    const emailStep = ui.step === "email";
    const form = h("form", {
        onsubmit: (event) => {
            event.preventDefault();
            const data = new FormData(event.target);
            if (emailStep) {
                const email = String(data.get("email")).trim();
                set({ busy: true, error: "", email });
                const codeReady = new Promise((resolve) => { pendingCode = resolve; });
                t3.signIn(email, () => { set({ step: "code", busy: false }); return codeReady; })
                    .then(async () => {
                        const status = await t3.status();
                        if (status.state !== "unregistered") await t3.grantScheduler().catch(() => { });
                        set({ view: status.state === "unregistered" ? "setup" : "app", status, fetchedAt: Date.now(), busy: false, error: "", replacing: false });
                    })
                    .catch((err) => { console.error("sign-in failed:", err); set({ step: "email", busy: false, error: /InsufficientCredit/i.test(String(err && err.message)) ? t("errCredit") : ui.step === "code" ? t("errCode") : t("errConnect") }); });
            } else {
                set({ busy: true, error: "" });
                pendingCode(String(data.get("code")).trim());
            }
        },
    },
        emailStep
            ? [h("label", { for: "email" }, t("email")), h("input", { id: "email", name: "email", type: "email", autocomplete: "email", required: true, value: ui.email })]
            : [h("label", { for: "code" }, t("code")), h("input", { id: "code", name: "code", inputmode: "numeric", autocomplete: "one-time-code", required: true }), h("p", { class: "note" }, t("codeHint"))],
        h("button", { class: "btn wide", type: "submit", disabled: ui.busy }, emailStep ? t("sendCode") : t("signIn")),
        h("p", { class: "error", role: "alert" }, ui.error));
    const stats = ui.stats
        ? h("div", { class: "stats" },
            h("div", {}, h("strong", {}, String(ui.stats.enrolled)), t("statPeople")),
            h("div", {}, h("strong", {}, String(ui.stats.alertsSent)), t("statAlerts")))
        : null;
    return h("main", { class: "center" },
        h("img", { class: "logo", src: "/logo.svg", alt: "Salama Check" }),
        h("p", { class: "mono" }, t("tag")),
        h("h1", {}, "Salama Check"),
        h("p", { class: "lede" }, t("tagline")),
        form,
        stats);
}

function setupView() {
    const contactRows = [0, 1, 2].map((i) => h("div", { class: "pair" },
        h("input", { name: `cname${i}`, placeholder: `${t("contactName")}${i ? ` (${t("optional")})` : ""}`, "aria-label": `${t("contact")} ${i + 1} ${t("contactName")}`, required: i === 0 }),
        h("input", { name: `cphone${i}`, type: "tel", placeholder: t("contactPhone"), "aria-label": `${t("contact")} ${i + 1} ${t("contactPhone")}`, required: i === 0 })));
    const options = (values, selected) => values.map((v) => h("option", { value: v, selected: v === selected }, `${v} ${t("hours")}`));
    const form = h("form", {
        onsubmit: async (event) => {
            event.preventDefault();
            const data = new FormData(event.target);
            const contacts = [0, 1, 2]
                .map((i) => ({ name: String(data.get(`cname${i}`)).trim(), phone: String(data.get(`cphone${i}`)).replace(/\s+/g, "") }))
                .filter((c) => c.name || c.phone);
            set({ busy: true, error: "" });
            try {
                await t3.register({
                    display_name: String(data.get("name")).trim(),
                    contacts,
                    note: String(data.get("note")).trim(),
                    interval_hours: Number(data.get("interval")),
                    grace_hours: Number(data.get("grace")),
                });
                await t3.grantScheduler();
                await t3.enroll();
                const status = await t3.status();
                set({ view: "app", tab: "dashboard", status, fetchedAt: Date.now(), busy: false, replacing: false });
            } catch {
                set({ busy: false, error: t("errPhone") });
            }
        },
    },
        h("div", { class: "field" }, h("label", { for: "name" }, t("yourName")), h("input", { id: "name", name: "name", autocomplete: "name", required: true, maxlength: 40 })),
        h("div", { class: "field" }, h("label", {}, t("contact")), contactRows),
        h("div", { class: "field" }, h("label", { for: "note" }, t("note")), h("textarea", { id: "note", name: "note", rows: 2, maxlength: 300 })),
        h("div", { class: "two field" },
            h("div", {}, h("label", { for: "interval" }, t("interval")), h("select", { id: "interval", name: "interval" }, options([12, 24, 48], 24))),
            h("div", {}, h("label", { for: "grace" }, t("grace")), h("select", { id: "grace", name: "grace" }, options([2, 6, 12], 6)))),
        h("button", { class: "btn wide", type: "submit", disabled: ui.busy }, ui.busy ? t("working") : ui.replacing ? t("saveChanges") : t("startChecks")),
        h("p", { class: "error", role: "alert" }, ui.error),
        ui.replacing ? h("button", { class: "ghost", type: "button", onclick: () => set({ view: "app", replacing: false, error: "" }) }, t("cancel")) : null);
    return h("main", { class: "page" },
        h("section", { class: "card", style: "max-width:34rem;margin:0 auto" },
            h("h2", {}, t("setupTitle")), h("p", { class: "lede" }, t("setupLede")), form));
}

function dashboardView() {
    const s = ui.status ?? { state: "ok", interval_hours: 24, grace_hours: 6, contacts: 0, last_checkin: 0 };
    const key = s.state === "ok" ? "Ok" : s.state === "due" ? "Late" : "Alerted";
    const last = s.last_checkin ? new Date(s.last_checkin * 1000).toLocaleString() : "-";
    const main = h("section", { class: "card hero" },
        ringEl(),
        h("div", {},
            h("p", { class: "mono", role: "status" }, t(`label${key}`)),
            h("h2", {}, t(`head${key}`)),
            h("p", { class: "lede" }, t(`copy${key}`)),
            h("button", {
                class: "btn", type: "button", disabled: ui.busy, onclick: async () => {
                    set({ busy: true, error: "" });
                    try { await t3.checkin(); await refreshStatus(); set({ busy: false }); }
                    catch { set({ busy: false, error: t("errGeneric") }); }
                }
            }, ui.busy ? t("checking") : t("imOkay")),
            h("p", { class: "error", role: "alert" }, ui.error)));
    const side = h("aside", {},
        h("section", { class: "card" }, h("h3", {}, t("cardCheckin")),
            h("div", { class: "row" }, h("span", {}, t("rowEvery")), h("span", {}, `${s.interval_hours} ${t("hours")}`)),
            h("div", { class: "row" }, h("span", {}, t("rowGrace")), h("span", {}, `${s.grace_hours} ${t("hours")}`)),
            h("div", { class: "row" }, h("span", {}, t("rowLast")), h("span", {}, last))),
        h("section", { class: "card" }, h("h3", {}, t("cardGuard")),
            h("div", { class: "row" }, h("span", {}, t("rowContacts")), h("span", {}, `${s.contacts} ${t("sealed")}`)),
            h("div", { class: "row" }, h("span", {}, t("rowAccount")), h("span", {}, short(t3.did()))),
      h("div", { class: "row" }, h("span", {}, t("rowScheduler")), h("span", {}, short(t3.AGENT_DID))),
            h("div", { class: "row" }, h("span", {}, t("rowContract")), h("span", {}, short(t3.CONTRACT)))));
    return h("main", { class: "page" }, h("div", { class: "grid" }, main, side), footer());
}

function short(value = "") {
    return value.length > 18 ? `${value.slice(0, 10)}...${value.slice(-6)}` : value;
}

async function loadHistory() {
    try { set({ history: await t3.history() }); }
    catch { set({ history: [], error: t("errGeneric") }); }
}

function historyView() {
    const rows = ui.history;
    const body = rows == null
        ? h("p", { class: "lede" }, t("working"))
        : rows.length === 0
            ? h("p", { class: "lede" }, t("historyEmpty"))
            : h("ul", { class: "log" }, rows.map((row) => {
                const key = `fn${row.fn[0].toUpperCase()}${row.fn.slice(1)}`;
          const label = t(key) === key ? row.fn : t(key);
                const bad = row.outcome !== "success";
                return h("li", {},
                    h("span", { class: bad ? "bad" : "" }, bad ? `${label} (${t("failed")})` : label),
                    h("span", { class: "who" }, row.at ? new Date(row.at).toLocaleString() : "-"),
                    h("span", { class: "who" }, row.by === "you" ? t("byYou") : t("byScheduler")));
            }));
    return h("main", { class: "page" },
        h("section", { class: "card", style: "max-width:40rem;margin:0 auto" },
            h("h2", {}, t("historyTitle")), h("p", { class: "lede" }, t("historyLede")), body,
            h("button", { class: "ghost", type: "button", onclick: loadHistory }, t("refresh")),
            h("p", { class: "error", role: "alert" }, ui.error)),
        footer());
}

function randomCode() {
    return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % 32]).join("");
}

async function startLink() {
    set({ busy: true, error: "" });
    const code = randomCode();
    try {
        if (ui.tgCheckin) await t3.grantCheckin();
        await t3.link(code);
        await t3.claimTelegram(code);
        const url = t3.BOT ? `https://t.me/${t3.BOT}?start=${code}` : null;
    const qr = url
      ? await QRCode.toDataURL(url, { width: 220, margin: 2, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } })
      : null;
    set({ tgCode: code, tgQr: qr, tgUrl: url, busy: false });
    } catch {
        set({ busy: false, error: t("errGeneric") });
    }
}

function qrBlock() {
  return h("div", { class: "qr" },
    h("img", { src: ui.tgQr, width: 220, height: 220, alt: t("tgScanAlt") }),
    h("p", { class: "note" }, t("tgScan")),
    ui.tgUrl ? h("p", {}, h("a", { href: ui.tgUrl, target: "_blank", rel: "noopener", style: "color:var(--blue-soft)" }, t("tgOpenHere"))) : null);
}

function settingsView() {
    const telegram = h("section", { class: "card" },
        h("h3", {}, t("tgTitle")),
        h("p", { class: "lede" }, t("tgLede")),
        ui.tgCode
            ? h("div", {},
                h("p", {}, t("tgSend")),
                h("div", { class: "code" }, `/link ${ui.tgCode}`),
                t3.BOT ? h("p", {}, h("a", { href: `https://t.me/${t3.BOT}`, target: "_blank", rel: "noopener", style: "color:var(--blue-soft)" }, t("tgOpen"))) : null)
            : h("div", {},
                h("label", { class: "check" },
                    h("input", { type: "checkbox", checked: ui.tgCheckin, onchange: (e) => { ui.tgCheckin = e.target.checked; } }),
                    h("span", {}, t("tgAllow"))),
                h("button", { class: "btn", type: "button", disabled: ui.busy, onclick: startLink }, ui.busy ? t("working") : t("tgButton"))));
    if (ui.tgQr) telegram.append(qrBlock());
  const contacts = h("section", { class: "card" },
        h("h3", {}, t("contactsTitle")), h("p", { class: "lede" }, t("contactsLede")),
        h("button", { class: "ghost", type: "button", onclick: () => set({ view: "setup", replacing: true, error: "" }) }, t("replace")));
    const danger = h("section", { class: "card" },
        h("h3", {}, t("dangerTitle")), h("p", { class: "lede" }, t("dangerLede")),
        ui.confirmForget
            ? h("div", { class: "actions" },
                h("button", {
                    class: "ghost danger", type: "button", disabled: ui.busy, onclick: async () => {
                        set({ busy: true });
                        try { await t3.forget(); set({ view: "setup", busy: false, confirmForget: false, status: null, replacing: false }); }
                        catch { set({ busy: false, error: t("errGeneric") }); }
                    }
                }, t("forgetConfirm")),
                h("button", { class: "ghost", type: "button", onclick: () => set({ confirmForget: false }) }, t("cancel")))
            : h("button", { class: "ghost danger", type: "button", onclick: () => set({ confirmForget: true }) }, t("dangerTitle")),
        h("p", { class: "error", role: "alert" }, ui.error));
    return h("main", { class: "page" }, h("div", { style: "max-width:40rem;margin:0 auto" }, telegram, contacts, danger), footer());
}

function render() {
    const authed = ui.view !== "signin";
    let body;
    if (ui.view === "signin") body = signInView();
    else if (ui.view === "setup") body = setupView();
    else body = ui.tab === "history" ? historyView() : ui.tab === "settings" ? settingsView() : dashboardView();
    app.replaceChildren(header(authed), body);
}

document.documentElement.lang = getLang();
render();
t3.publicStats().then((stats) => { ui.stats = stats; if (ui.view === "signin") render(); }).catch(() => { });
