"use client";
/* eslint-disable @next/next/no-img-element */
import {
  laserWorkshopId,
  type WorkshopView,
} from "@/lib/rosenwerk/laser-workshop";
import {
  isDockWorkshop,
  metalWorkshopId,
  type DockView,
} from "@/lib/rosenwerk/dock-workshops";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useI18n } from "@/i18n/client";
import { localizePathname } from "@/i18n/config";
import {
  type MapItem,
  pointInPolygon,
  floorLabel,
} from "@/lib/rosenwerk/geometry";
import context from "@/lib/rosenwerk/site.json";
import {
  walkingRoutes,
  walkingRoute,
  walkSummary,
  walkDirections,
} from "@/lib/rosenwerk/arrival";
import type { SceneState } from "./Scene";
import { mapNumbers } from "./numbering";
import Button from "@/components/knglmrt/Button";
import SearchField from "@/components/knglmrt/SearchField";
import SegmentedControl from "@/components/knglmrt/SegmentedControl";
import NativeSelect from "@/components/knglmrt/NativeSelect";
import Choice from "@/components/knglmrt/Choice";
import Face from "@/components/knglmrt/Face";
import { faCrosshairs } from "@fortawesome/free-solid-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import styles from "./map.module.css";
const Scene = dynamic(() => import("./Scene"), {
  ssr: false,
  loading: () => (
    <div className={styles.sceneStatus}>Die 3D-Karte wird geladen …</div>
  ),
});
const references = [
  {
    name: "Google Earth",
    url: "https://earth.google.com/web/search/Rosenwerk+Dresden",
  },
  {
    name: "Apple Karten",
    url: "https://maps.apple.com/place?place-id=IA01024A2363CF5EA",
  },
  {
    name: "Google Maps",
    url: "https://www.google.com/maps/search/Rosenwerk+Dresden/",
  },
  { name: "Dresden Geo", url: "https://stadtplan.dresden.de/?q=Jagdweg%201" },
];
export default function MapExplorer({
  items,
  unavailable,
}: {
  items: MapItem[];
  unavailable: boolean;
}) {
  const { locale } = useI18n();
  const [state, setState] = useState<SceneState>({
    mode: "site",
    routeId: walkingRoutes[0].id,
    stationOverview: false,
    level: 0,
    top: false,
    workshopView: "from-screen-printing",
    dockView: "from-dock",
    objects: false,
    labels: true,
    neighbors: true,
    selected: null,
    focus: null,
    revision: 0,
  });
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState<"places" | "all">("places"),
    [share, setShare] = useState("");
  const places = useMemo(
    () => items.filter((i) => i.type === "place"),
    [items],
  );
  const route = walkingRoute(state.routeId);
  const selected = items.find((i) => i.id === state.selected);
  const access = context.accessPoints.find((p) => p.id === state.selected);
  const building = context.buildings.find((b) => b.id === state.selected);
  const select = useCallback(
    (id: string) => {
      const item = items.find((i) => i.id === id);
      setState((s) => ({
        ...s,
        selected: id,
        stationOverview: false,
        workshopView: "from-screen-printing",
        dockView: "from-dock",
        level: item?.level ?? 0,
        focus: id,
        mode:
          item && id !== context.containers[0].resourceId ? "inside" : "site",
        objects: item && item.type !== "place" ? true : s.objects,
        revision: s.revision + 1,
      }));
      const url = new URL(window.location.href);
      url.searchParams.delete("anreise");
      url.searchParams.set("ort", id);
      url.searchParams.delete("umgebung");
      url.searchParams.delete("geschoss");
      window.history.replaceState(null, "", url);
      setShare("");
    },
    [items],
  );
  const showWalk = useCallback((id: string) => {
    const route = walkingRoute(id);
    setState((s) => ({
      ...s,
      mode: "arrival",
      routeId: route.id,
      stationOverview: false,
      level: 0,
      selected: null,
      focus: null,
      revision: s.revision + 1,
    }));
    const url = new URL(window.location.href);
    url.searchParams.delete("ort");
    url.searchParams.delete("geschoss");
    url.searchParams.set("anreise", route.id);
    url.searchParams.delete("umgebung");
    window.history.replaceState(null, "", url);
    setShare("");
  }, []);
  const changeMode = useCallback(
    (mode: "site" | "inside", level = 0, stationOverview = false) => {
      setState((s) => ({
        ...s,
        mode,
        stationOverview,
        level,
        selected: null,
        focus: null,
        revision: s.revision + 1,
      }));
      const url = new URL(window.location.href);
      url.searchParams.delete("ort");
      url.searchParams.delete("anreise");
      if (stationOverview) url.searchParams.set("umgebung", "1");
      else url.searchParams.delete("umgebung");
      if (mode === "inside") url.searchParams.set("geschoss", String(level));
      else url.searchParams.delete("geschoss");
      window.history.replaceState(null, "", url);
    },
    [],
  );
  useEffect(() => {
    const read = () => {
      const params = new URLSearchParams(window.location.search);
      const id = params.get("ort");
      if (
        id &&
        (items.some((i) => i.id === id) ||
          context.buildings.some((i) => i.id === id) ||
          context.accessPoints.some((p) => p.id === id) ||
          id === context.containers[0].resourceId)
      )
        select(id);
      else if (params.has("anreise")) showWalk(params.get("anreise") ?? "");
      else if (params.get("umgebung") === "1") changeMode("site", 0, true);
      else if (params.has("geschoss")) {
        const value = Number(params.get("geschoss"));
        if (
          [
            context.basement.level,
            0,
            ...context.upperFloors.map((f) => f.level),
          ].includes(value)
        ) {
          setState((s) => ({
            ...s,
            mode: "inside",
            stationOverview: false,
            level: value,
            selected: null,
            focus: null,
            revision: s.revision + 1,
          }));
        }
      } else changeMode("site");
    };
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, [items, select, showWalk, changeMode]);
  const visible = items.filter(
    (i) =>
      (filter === "all" || i.type === "place") &&
      i.name.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const visibleAccess = context.accessPoints.filter((p) =>
    (p.name + " " + p.side + " " + p.description)
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()),
  );
  const contained = building
    ? places.filter((p) => pointInPolygon(p.point, building.coordinates))
    : [];
  const numbers = useMemo(() => mapNumbers(items), [items]);
  const listed = visible.slice(0, 100);
  const inList =
    visibleAccess.some((p) => p.id === state.selected) ||
    listed.some((i) => i.id === state.selected);
  // Auf der Karte gewählt: den Eintrag in der Liste sichtbar machen, ohne die
  // Seite zu verschieben — nur die Liste scrollt.
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = results.current;
    const row = list?.querySelector<HTMLElement>('[data-selected="true"]');
    if (!list || !row) return;
    const top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTo({ top: Math.max(0, top - 8), behavior: "smooth" });
  }, [state.selected, state.revision]);
  function itemSubtitle(item: MapItem) {
    return item.type === "place"
      ? item.outdoor
        ? "Außenbereich"
        : item.features.some((f) => f.geometryType === "Polygon")
          ? floorLabel(item.level)
          : "Ort · Umriss noch offen"
      : "Inventargegenstand";
  }
  function closeDetail() {
    setState((s) => ({ ...s, selected: null }));
    const u = new URL(window.location.href);
    u.searchParams.delete("ort");
    if (state.mode === "inside")
      u.searchParams.set("geschoss", String(state.level));
    window.history.replaceState(null, "", u);
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setShare("Link kopiert");
    } catch {
      setShare("Bitte kopiere die Adresse aus der Browserleiste.");
    }
  }
  const shareStatus = share && (
    <p className={styles.shareStatus} role="status">
      {share}
    </p>
  );
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className="knglmrt-label">Konglomerat e.V. · Jagdweg 1–3 · Dresden</p>
          <h1 className={styles.title}>Rosenwerk entdecken</h1>
          <p className={styles.intro}>
            Werkstätten, Innenhof und die Container der Kunststoffschmiede.
          </p>
        </div>
        <Button
          kind="tertiary"
          size="medium"
          href={localizePathname("/resources", locale)}
        >
          Zum Inventar
        </Button>
      </header>
      <div className={styles.explorer}>
        <aside
          className={styles.sidebar}
          aria-label={
            state.mode === "arrival"
              ? "Fußweg zum Rosenwerk"
              : "Orte auf dem Gelände"
          }
        >
          {state.mode === "arrival" ? (
            <div className={styles.walkPanel} aria-live="polite">
              <p className="knglmrt-label">{route.mode}</p>
              <h2>{route.name}</h2>
              <p className={styles.walkTime}>{walkSummary(route)}</p>
              <p>Zum Haupteingang am Jagdweg 1–3</p>
              <ol>
                {walkDirections(route.id).map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
              <p className={styles.quiet}>
                Geschätzte Gehzeit bei normalem Tempo. Der Weg zum Haupteingang
                enthält Stufen.
              </p>
              <Button kind="quiet" onClick={copyLink}>
                Fußweg teilen
              </Button>
              {shareStatus}
            </div>
          ) : (
            <>
              <div className={styles.sideTop}>
                <div className={styles.sideHeading}>
                  <div>
                    <p className="knglmrt-label">Dein Weg ins Rosenwerk</p>
                    <h2>Was suchst du?</h2>
                  </div>
                  <span aria-hidden="true" className={styles.face}>
                    <Face number={6} size={44} />
                  </span>
                </div>
                <SearchField
                  aria-label="Raum oder Gegenstand suchen"
                  placeholder="Werkstatt, Raum, Maschine …"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    if (e.target.value) setFilter("all");
                  }}
                  onClear={() => setQuery("")}
                />
                <SegmentedControl
                  tone="ink"
                  size="small"
                  className={styles.filters}
                  value={filter}
                  onChange={setFilter}
                  options={[
                    {
                      value: "places",
                      label: (
                        <>
                          Orte{" "}
                          <span className="knglmrt-num">
                            {places.length + context.accessPoints.length}
                          </span>
                        </>
                      ),
                    },
                    { value: "all", label: "Gesamtes Inventar" },
                  ]}
                />
              </div>
              {unavailable && (
                <p className={styles.notice} role="status">
                  Das Inventar ist gerade nicht erreichbar. Das Geländemodell
                  bleibt sichtbar.
                </p>
              )}
              <div className={styles.results} ref={results}>
                {visibleAccess.map((p) => {
                  const active = state.selected === p.id;
                  return (
                    <div
                      key={p.id}
                      className={styles.result}
                      data-selected={active}
                    >
                      <button
                        className={styles.resultHead}
                        aria-expanded={active}
                        onClick={() => select(p.id)}
                      >
                        <span className={`knglmrt-num ${styles.number}`}>
                          {numbers.get(p.id)}
                        </span>
                        <span>
                          <strong>{p.name}</strong>
                          <small>{p.side}</small>
                        </span>
                      </button>
                      {active && (
                        <div className={styles.resultBody}>
                          <p>{p.description}</p>
                          <div className={styles.resultActions}>
                            <Button
                              kind="ghost"
                              size="chip"
                              className={styles.outline}
                              onClick={() => select(p.id)}
                            >
                              Hinführen
                            </Button>
                            <Button
                              kind="ghost"
                              size="chip"
                              className={styles.outline}
                              onClick={copyLink}
                            >
                              Link kopieren
                            </Button>
                          </div>
                          {shareStatus}
                        </div>
                      )}
                    </div>
                  );
                })}
                {!visible.length && !visibleAccess.length && (
                  <p className={styles.notice}>
                    {query
                      ? "Kein passender Ort gefunden."
                      : "Noch keine verorteten Einträge vorhanden."}
                  </p>
                )}
                {listed.map((item) => {
                  const active = state.selected === item.id;
                  return (
                    <div
                      key={item.id}
                      className={styles.result}
                      data-selected={active}
                    >
                      <button
                        className={styles.resultHead}
                        aria-expanded={active}
                        onClick={() => select(item.id)}
                      >
                        <span className={`knglmrt-num ${styles.number}`}>
                          {numbers.get(item.id)}
                        </span>
                        <span>
                          <strong>{item.name}</strong>
                          <small>{itemSubtitle(item)}</small>
                        </span>
                      </button>
                      {active && (
                        <div className={styles.resultBody}>
                          {item.image && /^https?:\/\//.test(item.image) && (
                            <img
                              src={item.image}
                              alt={item.name}
                              loading="lazy"
                              className={styles.preview}
                            />
                          )}
                          <p>
                            {item.features.some(
                              (f) => f.geometryType === "Polygon",
                            )
                              ? "Umriss aus dem Inventar."
                              : "Position aus dem Inventar. Der Umriss ist noch offen."}
                          </p>
                          <div className={styles.resultActions}>
                            <Button
                              kind="ghost"
                              size="chip"
                              className={styles.outline}
                              onClick={() => select(item.id)}
                            >
                              Hinführen
                            </Button>
                            <Button
                              kind="ghost"
                              size="chip"
                              className={styles.outline}
                              onClick={copyLink}
                            >
                              Link kopieren
                            </Button>
                            <Button
                              kind="ghost"
                              size="chip"
                              className={styles.outline}
                              href={localizePathname(
                                `/resources/${encodeURIComponent(item.slug ?? item.id)}`,
                                locale,
                              )}
                            >
                              Im Inventar
                            </Button>
                          </div>
                          {shareStatus}
                        </div>
                      )}
                    </div>
                  );
                })}
                {visible.length > 100 && (
                  <p className={styles.notice}>
                    {visible.length} Treffer – grenze die Suche ein, um weitere
                    Gegenstände zu finden.
                  </p>
                )}
              </div>
            </>
          )}
        </aside>
        <section className={styles.viewport} aria-label="Geländekarte">
          <Scene
            items={items}
            state={state}
            onSelect={(id) =>
              walkingRoutes.some((route) => route.id === id)
                ? showWalk(id)
                : select(id)
            }
          />
          <div className={styles.topLeft}>
            <SegmentedControl
              tone="ink"
              size="small"
              className={styles.toolbar}
              value={state.mode}
              onChange={(mode) =>
                mode === "arrival" ? showWalk(state.routeId) : changeMode(mode)
              }
              options={[
                { value: "site", label: "Gelände" },
                { value: "inside", label: "Innenräume" },
                { value: "arrival", label: "Anreise" },
              ]}
            />
            {state.mode !== "inside" ? (
              <div className={styles.indoorTools}>
                {state.mode === "arrival" ? (
                  <NativeSelect
                    label="Ab"
                    value={route.id}
                    onChange={(e) => showWalk(e.target.value)}
                  >
                    {walkingRoutes.map((r) => (
                      <option value={r.id} key={r.id}>
                        {r.mode === "Straßenbahn" ? "Tram" : "S-Bahn"} ·{" "}
                        {r.name}
                      </option>
                    ))}
                  </NativeSelect>
                ) : (
                  <NativeSelect
                    label="Ausschnitt"
                    value={state.stationOverview ? "stations" : "site"}
                    onChange={(e) =>
                      changeMode("site", 0, e.target.value === "stations")
                    }
                  >
                    <option value="site">Rosenwerk</option>
                    <option value="stations">Bis zu den Haltestellen</option>
                  </NativeSelect>
                )}
                <Choice
                  kind="switch"
                  label="Nachbargebäude"
                  className={styles.switch}
                  checked={state.neighbors}
                  onChange={(e) =>
                    setState((s) => ({ ...s, neighbors: e.target.checked }))
                  }
                />
              </div>
            ) : (
              <div className={styles.indoorTools}>
                <NativeSelect
                  label="Geschoss"
                  value={state.level}
                  onChange={(e) => changeMode("inside", Number(e.target.value))}
                >
                  <option value={-1}>Keller</option>
                  <option value={0}>Erdgeschoss</option>
                  {context.upperFloors.map(({ level }) => (
                    <option key={level} value={level}>
                      {level}. Obergeschoss
                    </option>
                  ))}
                </NativeSelect>
                {state.focus === laserWorkshopId && !state.top && (
                  <NativeSelect
                    label="Blickrichtung"
                    value={state.workshopView}
                    onChange={(e) => {
                      const workshopView = e.target.value as WorkshopView;
                      setState((s) => ({
                        ...s,
                        workshopView,
                        revision: s.revision + 1,
                      }));
                    }}
                  >
                    <option value="from-screen-printing">Vom Siebdruck</option>
                    <option value="printer-racks">Zur RON-Tür</option>
                  </NativeSelect>
                )}
                {isDockWorkshop(state.focus) && !state.top && (
                  <NativeSelect
                    label="Blickrichtung"
                    value={state.dockView}
                    onChange={(e) => {
                      const dockView = e.target.value as DockView;
                      setState((s) => ({
                        ...s,
                        dockView,
                        revision: s.revision + 1,
                      }));
                    }}
                  >
                    <option value="from-dock">Vom Ladetor</option>
                    <option value="towards-dock">Zur Laderampe</option>
                    {state.focus === metalWorkshopId ? (
                      <option value="bicycle-area">Zum Fahrradbereich</option>
                    ) : (
                      <option value="cnc">Zur CNC-Fräse</option>
                    )}
                  </NativeSelect>
                )}
                {state.level <= 1 ? (
                  <Choice
                    kind="switch"
                    label="Weitere Inventarmarker"
                    className={styles.switch}
                    checked={state.objects}
                    onChange={(e) =>
                      setState((s) => ({ ...s, objects: e.target.checked }))
                    }
                  />
                ) : (
                  <p className={styles.quiet}>
                    Geschossumriss · Raumaufteilung offen
                  </p>
                )}
              </div>
            )}
          </div>
          <div className={styles.viewControls}>
            <button
              title="Draufsicht / räumliche Ansicht"
              aria-label="Draufsicht umschalten"
              aria-pressed={state.top}
              onClick={() =>
                setState((s) => ({
                  ...s,
                  top: !s.top,
                  revision: s.revision + 1,
                }))
              }
            >
              {state.top ? "3D" : "2D"}
            </button>
            <button
              title="Gesamte Ansicht"
              aria-label="Ansicht zurücksetzen"
              onClick={() =>
                state.mode === "arrival"
                  ? showWalk(state.routeId)
                  : changeMode(state.mode, state.level, state.stationOverview)
              }
            >
              <FontAwesomeIcon icon={faCrosshairs} />
            </button>
            <button
              title="Beschriftungen"
              aria-label="Beschriftungen umschalten"
              aria-pressed={state.labels}
              onClick={() => setState((s) => ({ ...s, labels: !s.labels }))}
            >
              Aa
            </button>
          </div>
          {(selected || building || access) && (
            <div
              className={[
                styles.detail,
                access ? styles.accessDetail : "",
                inList ? styles.detailInList : "",
              ]
                .filter(Boolean)
                .join(" ")}
              aria-live="polite"
            >
              <Button
                kind="ghost"
                size="chip"
                iconOnly
                className={styles.close}
                aria-label="Details schließen"
                onClick={closeDetail}
              >
                ×
              </Button>
              <p className="knglmrt-label">
                {selected
                  ? selected.outdoor
                    ? "Außenbereich"
                    : floorLabel(selected.level)
                  : access
                    ? "Zugang"
                    : "Gebäude"}
              </p>
              <h2>{selected?.name ?? access?.name ?? building?.name}</h2>
              {access && (
                <>
                  <p className={styles.accessCopy}>
                    <strong>{access.side}</strong>
                    <br />
                    {access.description}
                  </p>
                  <details className={styles.accessDirections} key={access.id}>
                    <summary>{access.side}</summary>
                    <p>{access.description}</p>
                  </details>
                </>
              )}
              {selected?.image && /^https?:\/\//.test(selected.image) && (
                <img
                  src={selected.image}
                  alt={selected.name}
                  loading="lazy"
                  className={styles.preview}
                />
              )}
              {selected && (
                <>
                  <p>
                    {selected.features.some((f) => f.geometryType === "Polygon")
                      ? "Umriss aus dem Inventar."
                      : "Position aus dem Inventar. Der Umriss ist noch offen."}
                  </p>
                  <Button
                    kind="primary"
                    fullWidth
                    href={localizePathname(
                      `/resources/${encodeURIComponent(selected.slug ?? selected.id)}`,
                      locale,
                    )}
                  >
                    Details im Inventar
                  </Button>
                </>
              )}
              {building && (
                <>
                  <p>
                    {building.heightEstimated
                      ? "Der Hochbau reicht bis ins 3. Obergeschoss. Seine Dachfläche liegt etwa 19–20 m über dem Hof. Der Flügel am Jagdweg hat zwei volle Fensterreihen über den Sockelfenstern."
                      : "Vereinfachter Baukörper aus Kartendaten."}
                  </p>
                  {contained.length > 0 ? (
                    <>
                      <Button
                        kind="primary"
                        fullWidth
                        onClick={() => changeMode("inside")}
                      >
                        Gebäude öffnen
                      </Button>
                      <div className={styles.roomLinks}>
                        {contained.map((p) => (
                          <button key={p.id} onClick={() => select(p.id)}>
                            <span className="knglmrt-num">
                              {numbers.get(p.id)}
                            </span>
                            {p.name}
                          </button>
                        ))}
                      </div>
                    </>
                  ) : (
                    <p>Hier sind noch keine Innenräume zugeordnet.</p>
                  )}
                </>
              )}
              <Button
                kind="tertiary"
                size="chip"
                className={styles.share}
                onClick={copyLink}
              >
                Ort teilen
              </Button>
              {shareStatus}
            </div>
          )}
          <div className={styles.mapFooter}>
            <span>
              <i />{" "}
              {state.mode === "inside"
                ? floorLabel(state.level)
                : state.mode === "arrival"
                  ? walkSummary(route)
                  : "Rosenwerk · Gelände"}
            </span>
            <span>Ziehen: drehen · Scrollen: zoomen</span>
          </div>
        </section>
      </div>
      <footer className={styles.footer}>
        <p>
          Dachhöhen aus Geländedaten · Deckenhöhen und Rampenmaße angenähert ·
          Raumumrisse aus dem Inventar.
        </p>
        <div>
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            © OpenStreetMap-Mitwirkende · ODbL
          </a>
          <a
            href="https://www.govdata.de/dl-de/by-2-0"
            target="_blank"
            rel="noreferrer"
          >
            GeoSN · dl-de/by-2-0
          </a>
          <span>Referenzen</span>
          {references.map((r) => (
            <a key={r.name} href={r.url} target="_blank" rel="noreferrer">
              {r.name} ↗
            </a>
          ))}
        </div>
      </footer>
    </div>
  );
}
