(() => {
  "use strict";

  const LOCAL_STORAGE_KEY = "hh-ctk-departures-settings-v1";
  const FALLBACK_CONFIG = {
    apiBase: "https://huxley2.azurewebsites.net",
    accessToken: "",
    refreshSeconds: 60,
    timeWindowMinutes: 120,
    stationBoardRows: 50,
    enrichServices: true,
    routes: [
      { id: "hhe-ctk", from: "HHE", fromName: "Haywards Heath", to: "CTK", toName: "City Thameslink" },
      { id: "ctk-hhe", from: "CTK", fromName: "City Thameslink", to: "HHE", toName: "Haywards Heath" }
    ]
  };

  const config = normaliseConfig({
    ...FALLBACK_CONFIG,
    ...(window.DEPARTURES_CONFIG || {}),
    ...readSavedSettings()
  });

  const state = {
    isRefreshing: false,
    countdown: config.refreshSeconds,
    lastUpdated: null,
    timerId: null
  };

  const els = {};

  document.addEventListener("DOMContentLoaded", init);

  function init() {
    cacheElements();
    renderBoardShells();
    loadSettingsForm();
    bindEvents();
    refreshAll();
    startCountdown();
    registerServiceWorker();
  }

  function cacheElements() {
    els.routeBoards = document.querySelector("#routeBoards");
    els.boardTemplate = document.querySelector("#boardTemplate");
    els.lastUpdated = document.querySelector("#lastUpdated");
    els.nextRefresh = document.querySelector("#nextRefresh");
    els.endpointLabel = document.querySelector("#endpointLabel");
    els.refreshNow = document.querySelector("#refreshNow");
    els.openSettings = document.querySelector("#openSettings");
    els.settingsDialog = document.querySelector("#settingsDialog");
    els.settingsForm = document.querySelector("#settingsForm");
    els.saveSettings = document.querySelector("#saveSettings");
    els.resetSettings = document.querySelector("#resetSettings");
    els.apiBase = document.querySelector("#apiBase");
    els.accessToken = document.querySelector("#accessToken");
    els.refreshSeconds = document.querySelector("#refreshSeconds");
    els.timeWindowMinutes = document.querySelector("#timeWindowMinutes");
    els.stationBoardRows = document.querySelector("#stationBoardRows");
    els.enrichServices = document.querySelector("#enrichServices");
  }

  function bindEvents() {
    els.refreshNow.addEventListener("click", () => refreshAll({ manual: true }));
    els.openSettings.addEventListener("click", () => {
      loadSettingsForm();
      if (typeof els.settingsDialog.showModal === "function") {
        els.settingsDialog.showModal();
      }
    });
    els.saveSettings.addEventListener("click", saveSettingsFromForm);
    els.resetSettings.addEventListener("click", resetSettings);
  }

  function renderBoardShells() {
    els.routeBoards.textContent = "";
    for (const route of config.routes) {
      const fragment = els.boardTemplate.content.cloneNode(true);
      const card = fragment.querySelector(".board-card");
      card.dataset.routeId = route.id;
      fragment.querySelector(".direction").textContent = `${route.from} to ${route.to}`;
      fragment.querySelector("h2").textContent = `${route.fromName} to ${route.toName}`;
      fragment.querySelector(".board-meta").textContent = "Loading...";
      els.routeBoards.appendChild(fragment);
    }
    updateGlobalStatus();
  }

  function loadSettingsForm() {
    els.apiBase.value = config.apiBase;
    els.accessToken.value = config.accessToken;
    els.refreshSeconds.value = String(config.refreshSeconds);
    els.timeWindowMinutes.value = String(config.timeWindowMinutes);
    els.stationBoardRows.value = String(config.stationBoardRows);
    els.enrichServices.checked = Boolean(config.enrichServices);
  }

  function saveSettingsFromForm() {
    const nextConfig = normaliseConfig({
      ...config,
      apiBase: els.apiBase.value,
      accessToken: els.accessToken.value,
      refreshSeconds: Number(els.refreshSeconds.value),
      timeWindowMinutes: Number(els.timeWindowMinutes.value),
      stationBoardRows: Number(els.stationBoardRows.value),
      enrichServices: els.enrichServices.checked
    });

    Object.assign(config, nextConfig);
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify({
      apiBase: config.apiBase,
      accessToken: config.accessToken,
      refreshSeconds: config.refreshSeconds,
      timeWindowMinutes: config.timeWindowMinutes,
      stationBoardRows: config.stationBoardRows,
      enrichServices: config.enrichServices
    }));

    state.countdown = config.refreshSeconds;
    updateGlobalStatus();
    els.settingsDialog.close();
    refreshAll({ manual: true });
  }

  function resetSettings() {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
    const reset = normaliseConfig({ ...FALLBACK_CONFIG, ...(window.DEPARTURES_CONFIG || {}) });
    Object.assign(config, reset);
    loadSettingsForm();
    state.countdown = config.refreshSeconds;
    updateGlobalStatus();
  }

  async function refreshAll() {
    if (state.isRefreshing) return;
    state.isRefreshing = true;
    state.countdown = config.refreshSeconds;
    els.refreshNow.disabled = true;
    els.refreshNow.textContent = "Refreshing...";
    updateGlobalStatus("Refreshing live boards...");

    const settled = await Promise.allSettled(config.routes.map(fetchRouteDepartures));

    settled.forEach((result, index) => {
      const route = config.routes[index];
      if (result.status === "fulfilled") {
        renderRoute(route, result.value);
      } else {
        renderRouteError(route, result.reason);
      }
    });

    state.lastUpdated = new Date();
    state.isRefreshing = false;
    state.countdown = config.refreshSeconds;
    els.refreshNow.disabled = false;
    els.refreshNow.textContent = "Refresh now";
    updateGlobalStatus();
  }

  async function fetchRouteDepartures(route) {
    const board = await fetchBoard(route);
    let rawServices = extractTrainServices(board);
    let services = filterServicesForRoute(rawServices, route);

    const hasExpandedCallingPoints = rawServices.some((service) => extractCallingPoints(service.subsequentCallingPoints).length > 0);

    if (!services.length && config.enrichServices && rawServices.length && !hasExpandedCallingPoints) {
      const enriched = await enrichWithServiceDetails(rawServices.slice(0, 18));
      rawServices = enriched;
      services = filterServicesForRoute(rawServices, route);
    }

    services.sort((a, b) => compareTimes(a.service.std, b.service.std));

    return {
      generatedAt: parseDate(board.generatedAt || board.generatedAtUTC || board.dateTimeGenerated),
      locationName: board.locationName || route.fromName,
      crs: board.crs || route.from,
      messages: extractMessages(board),
      scanned: rawServices.length,
      services
    };
  }

  async function fetchBoard(route) {
    const url = buildDeparturesUrl(route);
    return fetchJson(url);
  }

  async function enrichWithServiceDetails(services) {
    const concurrency = 4;
    const output = [];
    for (let i = 0; i < services.length; i += concurrency) {
      const chunk = services.slice(i, i + concurrency);
      const enrichedChunk = await Promise.all(chunk.map(async (service) => {
        const id = getServiceId(service);
        if (!id) return service;
        try {
          const details = await fetchJson(buildServiceUrl(id));
          return { ...service, ...details };
        } catch (_error) {
          return service;
        }
      }));
      output.push(...enrichedChunk);
    }
    return output;
  }

  function buildDeparturesUrl(route) {
    const base = trimTrailingSlash(config.apiBase);
    const path = `/departures/${encodeURIComponent(route.from)}/${config.stationBoardRows}`;
    const url = new URL(base + path);
    url.searchParams.set("expand", "true");
    url.searchParams.set("timeWindow", String(config.timeWindowMinutes));
    url.searchParams.set("timeOffset", "0");
    if (config.accessToken) url.searchParams.set("accessToken", config.accessToken);
    return url;
  }

  function buildServiceUrl(serviceId) {
    const base = trimTrailingSlash(config.apiBase);
    const safeId = serviceId.alreadyEncoded ? serviceId.value : encodeURIComponent(serviceId.value);
    const url = new URL(`${base}/service/${safeId}`);
    if (config.accessToken) url.searchParams.set("accessToken", config.accessToken);
    return url;
  }

  async function fetchJson(url) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 18000);
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        cache: "no-store",
        signal: controller.signal
      });
      const text = await response.text();
      if (!response.ok) {
        const detail = text ? ` ${stripTags(text).slice(0, 220)}` : "";
        throw new Error(`Endpoint returned HTTP ${response.status}.${detail}`);
      }
      try {
        return JSON.parse(text);
      } catch (_error) {
        throw new Error("Endpoint did not return JSON. Check the API base URL and token.");
      }
    } catch (error) {
      if (error.name === "AbortError") {
        throw new Error("The live data request timed out. Try refreshing, or check the endpoint status.");
      }
      throw error;
    } finally {
      window.clearTimeout(timeoutId);
    }
  }

  function filterServicesForRoute(services, route) {
    return services
      .map((service) => ({ service, match: findTargetCallingPoint(service, route.to) }))
      .filter((entry) => entry.match);
  }

  function findTargetCallingPoint(service, targetCrs) {
    const target = normaliseCrs(targetCrs);
    const destinations = [
      ...extractLocations(service.destination),
      ...extractLocations(service.destinations),
      ...extractLocations(service.currentDestinations)
    ];

    const directDestination = destinations.find((location) => normaliseCrs(location.crs || location.crsCode) === target);
    const callingPoints = extractCallingPoints(service.subsequentCallingPoints);
    const call = callingPoints.find((point) => normaliseCrs(point.crs || point.crsCode) === target);

    if (call) {
      return {
        crs: target,
        locationName: call.locationName || directDestination?.locationName || target,
        scheduled: call.st || call.sta || call.scheduledTime || null,
        expected: call.et || call.eta || call.at || null,
        isCancelled: Boolean(call.isCancelled)
      };
    }

    if (directDestination) {
      return {
        crs: target,
        locationName: directDestination.locationName || target,
        scheduled: service.sta || service.std || null,
        expected: service.eta || service.etd || null,
        isCancelled: Boolean(service.isCancelled)
      };
    }

    return null;
  }

  function extractTrainServices(board) {
    const candidates = [
      board.trainServices,
      board.TrainServices,
      board.services,
      board.departures?.all,
      board.departures?.trainServices
    ];
    for (const candidate of candidates) {
      if (Array.isArray(candidate)) return candidate.filter(Boolean);
    }
    return [];
  }

  function extractCallingPoints(groups) {
    if (!groups) return [];
    if (Array.isArray(groups) && groups.every((item) => item && (item.crs || item.crsCode || item.locationName))) {
      return groups;
    }

    const points = [];
    const groupArray = Array.isArray(groups) ? groups : [groups];
    for (const group of groupArray) {
      if (!group) continue;
      const cp = group.callingPoint || group.callingPoints || group.CallingPoint;
      if (Array.isArray(cp)) points.push(...cp.filter(Boolean));
      else if (cp) points.push(cp);
    }
    return points;
  }

  function extractLocations(value) {
    if (!value) return [];
    if (Array.isArray(value)) return value.filter(Boolean);
    if (Array.isArray(value.location)) return value.location.filter(Boolean);
    return [value];
  }

  function extractMessages(board) {
    const raw = board.nrccMessages || board.messages || board.NrccMessages || [];
    const items = Array.isArray(raw) ? raw : [raw];
    return items
      .map((item) => {
        if (!item) return "";
        if (typeof item === "string") return stripTags(item);
        return stripTags(item.value || item.message || item.xhtmlMessage || item.text || "");
      })
      .filter(Boolean);
  }

  function renderRoute(route, data) {
    const card = getCard(route);
    const tbody = card.querySelector("tbody");
    const error = card.querySelector(".board-error");
    const empty = card.querySelector(".empty-state");
    const meta = card.querySelector(".board-meta");
    const messages = card.querySelector(".message-list");

    error.hidden = true;
    error.textContent = "";
    tbody.textContent = "";
    meta.textContent = boardMetaText(data, route);

    renderMessages(messages, data.messages);

    if (!data.services.length) {
      empty.hidden = false;
      return;
    }

    empty.hidden = true;
    for (const entry of data.services) {
      tbody.appendChild(renderServiceRow(entry, route));
    }
  }

  function renderRouteError(route, reason) {
    const card = getCard(route);
    const tbody = card.querySelector("tbody");
    const error = card.querySelector(".board-error");
    const empty = card.querySelector(".empty-state");
    const meta = card.querySelector(".board-meta");
    const messages = card.querySelector(".message-list");

    tbody.textContent = "";
    messages.hidden = true;
    messages.textContent = "";
    empty.hidden = true;
    meta.textContent = "Could not load";
    error.hidden = false;
    error.textContent = humanError(reason);
  }

  function renderMessages(container, messages) {
    container.textContent = "";
    if (!messages.length) {
      container.hidden = true;
      return;
    }
    container.hidden = false;
    const list = document.createElement("ul");
    for (const message of messages) {
      const item = document.createElement("li");
      item.textContent = message;
      list.appendChild(item);
    }
    container.appendChild(list);
  }

  function renderServiceRow(entry, route) {
    const { service, match } = entry;
    const row = document.createElement("tr");
    const status = service.isCancelled || match.isCancelled
      ? "Cancelled"
      : (service.etd || service.eta || "--");

    row.appendChild(cell(timeCell(service.std || service.sta || "--", service.rsid || service.serviceID || "")));
    row.appendChild(cell(statusPill(status)));
    row.appendChild(cell(service.platform || "--"));
    row.appendChild(cell(destinationText(service)));
    row.appendChild(cell(targetArrivalText(match, route)));
    row.appendChild(cell(notesText(service)));
    return row;
  }

  function timeCell(main, sub) {
    const wrap = document.createElement("span");
    const primary = document.createElement("span");
    primary.className = "primary-time";
    primary.textContent = main;
    wrap.appendChild(primary);
    if (sub) {
      const secondary = document.createElement("span");
      secondary.className = "subtle";
      secondary.textContent = String(sub);
      wrap.appendChild(secondary);
    }
    return wrap;
  }

  function statusPill(status) {
    const text = String(status || "--");
    const pill = document.createElement("span");
    pill.className = "status-pill " + statusClass(text);
    pill.textContent = text;
    return pill;
  }

  function statusClass(status) {
    const value = status.toLowerCase();
    if (value.includes("cancel") || value.includes("no report")) return "bad";
    if (value.includes("delay") || /^\d{2}:\d{2}$/.test(value)) return "warn";
    if (value.includes("on time")) return "ok";
    return "warn";
  }

  function destinationText(service) {
    const destinations = extractLocations(service.destination || service.destinations || service.currentDestinations);
    const names = destinations.map((item) => item.locationName || item.crs || item.crsCode).filter(Boolean);
    const via = destinations.map((item) => item.via).filter(Boolean).join(" ");
    const text = names.length ? names.join(" / ") : "--";
    return via ? `${text} ${via}` : text;
  }

  function targetArrivalText(match, route) {
    const expected = match.expected && match.expected !== "On time" ? ` (${match.expected})` : "";
    const scheduled = match.scheduled || "time not shown";
    return `${route.toName}: ${scheduled}${expected}`;
  }

  function notesText(service) {
    const parts = [];
    if (service.operator) parts.push(service.operator);
    if (service.length) parts.push(`${service.length} coaches`);
    if (service.cancelReason) parts.push(`Cancelled: ${service.cancelReason}`);
    if (service.delayReason) parts.push(`Delay: ${service.delayReason}`);
    return parts.join(". ") || "--";
  }

  function cell(content) {
    const td = document.createElement("td");
    if (content instanceof Node) td.appendChild(content);
    else td.textContent = String(content ?? "--");
    return td;
  }

  function boardMetaText(data, route) {
    const generated = data.generatedAt ? formatClock(data.generatedAt) : "time unknown";
    return `${data.services.length} shown / ${data.scanned} scanned - ${route.from} board ${generated}`;
  }

  function getCard(route) {
    return document.querySelector(`[data-route-id="${CSS.escape(route.id)}"]`);
  }

  function startCountdown() {
    window.clearInterval(state.timerId);
    state.timerId = window.setInterval(() => {
      if (!state.isRefreshing) {
        state.countdown -= 1;
        if (state.countdown <= 0) refreshAll();
      }
      updateGlobalStatus();
    }, 1000);
  }

  function updateGlobalStatus(overrideStatus) {
    els.lastUpdated.textContent = overrideStatus || (state.lastUpdated ? formatDateTime(state.lastUpdated) : "Not loaded yet");
    els.nextRefresh.textContent = state.isRefreshing ? "Refreshing now" : `${Math.max(state.countdown, 0)}s`;
    els.endpointLabel.textContent = trimTrailingSlash(config.apiBase);
  }

  function readSavedSettings() {
    try {
      return JSON.parse(localStorage.getItem(LOCAL_STORAGE_KEY) || "{}");
    } catch (_error) {
      return {};
    }
  }

  function normaliseConfig(value) {
    const routes = Array.isArray(value.routes) && value.routes.length ? value.routes : FALLBACK_CONFIG.routes;
    return {
      apiBase: trimTrailingSlash(String(value.apiBase || FALLBACK_CONFIG.apiBase)),
      accessToken: String(value.accessToken || "").trim(),
      refreshSeconds: clampNumber(value.refreshSeconds, 20, 600, FALLBACK_CONFIG.refreshSeconds),
      timeWindowMinutes: clampNumber(value.timeWindowMinutes, 15, 120, FALLBACK_CONFIG.timeWindowMinutes),
      stationBoardRows: clampNumber(value.stationBoardRows, 10, 149, FALLBACK_CONFIG.stationBoardRows),
      enrichServices: value.enrichServices !== false,
      routes: routes.map((route) => ({
        id: route.id,
        from: normaliseCrs(route.from),
        fromName: route.fromName,
        to: normaliseCrs(route.to),
        toName: route.toName
      }))
    };
  }

  function clampNumber(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, Math.round(number)));
  }

  function normaliseCrs(value) {
    return String(value || "").trim().toUpperCase();
  }

  function trimTrailingSlash(value) {
    return String(value || "").trim().replace(/\/+$/, "");
  }

  function parseDate(value) {
    if (!value) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function compareTimes(a, b) {
    return minutesSinceMidnight(a) - minutesSinceMidnight(b);
  }

  function minutesSinceMidnight(value) {
    const match = String(value || "").match(/^(\d{1,2}):(\d{2})$/);
    if (!match) return Number.MAX_SAFE_INTEGER;
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function formatClock(date) {
    return new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }).format(date);
  }

  function formatDateTime(date) {
    return new Intl.DateTimeFormat("en-GB", {
      weekday: "short",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    }).format(date);
  }

  function getServiceId(service) {
    if (service.serviceIdUrlSafe) return { value: String(service.serviceIdUrlSafe), alreadyEncoded: true };
    if (service.serviceIdGuid) return { value: String(service.serviceIdGuid), alreadyEncoded: false };
    if (service.serviceID) return { value: String(service.serviceID), alreadyEncoded: false };
    if (service.serviceId) return { value: String(service.serviceId), alreadyEncoded: false };
    if (service.serviceIdPercentEncoded) return { value: String(service.serviceIdPercentEncoded), alreadyEncoded: true };
    return null;
  }

  function humanError(reason) {
    const message = reason instanceof Error ? reason.message : String(reason || "Unknown error");
    if (message.toLowerCase().includes("failed to fetch")) {
      return "Could not reach the endpoint. Check CORS support, API base URL, network access, and your token.";
    }
    return message;
  }

  function stripTags(value) {
    const text = String(value || "");
    if (!text.includes("<")) return text.trim();
    const div = document.createElement("div");
    div.innerHTML = text;
    return (div.textContent || div.innerText || "").replace(/\s+/g, " ").trim();
  }

  function registerServiceWorker() {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("./service-worker.js").catch(() => {});
    }
  }
})();
