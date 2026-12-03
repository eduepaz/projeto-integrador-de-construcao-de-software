import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, auth, ApiError, AuthUser, Role, generateUUID } from "./api/client";
import { realtime, RealtimeMessage } from "./api/realtime";

type Page =
  | "login" | "signup" | "events" | "event" | "seats" | "reservation" | "checkout"
  | "processing" | "success" | "ticket" | "tickets" | "orders" | "order"
  | "organizer" | "organizer-events" | "create-event" | "manage-seats" | "sales"
  | "operator" | "admin" | "admin-users" | "audit" | "navigation" | "states";

type IconName = "search" | "bell" | "user" | "calendar" | "pin" | "clock" | "ticket" |
  "arrow" | "check" | "chevron" | "grid" | "orders" | "chart" | "users" | "shield" |
  "plus" | "edit" | "download" | "logout" | "menu" | "x" | "card";

const paths: Record<IconName, React.ReactNode> = {
  search: <><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9"/><path d="M10 21h4"/></>,
  user: <><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/></>,
  pin: <><path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2"/></>,
  clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
  ticket: <><path d="M3 8a3 3 0 0 0 0 6v4h18v-4a3 3 0 0 0 0-6V4H3Z"/><path d="M13 7h4M13 11h4M13 15h4M9 4v14"/></>,
  arrow: <><path d="M5 12h14M14 7l5 5-5 5"/></>,
  check: <path d="m5 12 4 4L19 6"/>,
  chevron: <path d="m9 18 6-6-6-6"/>,
  grid: <><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></>,
  orders: <><path d="M5 3h14v18H5z"/><path d="M8 8h8M8 12h8M8 16h5"/></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></>,
  users: <><circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17 14a5 5 0 0 1 4 6"/></>,
  shield: <path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/>,
  plus: <path d="M12 5v14M5 12h14"/>,
  edit: <><path d="m4 20 4-1 11-11-3-3L5 16Z"/><path d="m14 7 3 3"/></>,
  download: <><path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 20h16"/></>,
  logout: <><path d="M10 4H4v16h6M14 8l4 4-4 4M8 12h10"/></>,
  menu: <path d="M4 7h16M4 12h16M4 17h16"/>,
  x: <path d="m6 6 12 12M18 6 6 18"/>,
  card: <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/></>,
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

function Logo({ onClick }: { onClick?: () => void }) {
  return <button className="logo" onClick={onClick} aria-label="PulsePass, página inicial"><span className="logo-mark">P</span><span>PulsePass</span></button>;
}

function Button({ children, onClick, variant = "primary", icon, disabled = false, className = "", type = "button" }: {
  children: React.ReactNode; onClick?: () => void; variant?: "primary" | "secondary" | "outline" | "danger" | "ghost";
  icon?: IconName; disabled?: boolean; className?: string; type?: "button" | "submit";
}) {
  return <button type={type} disabled={disabled} onClick={onClick} className={`btn btn-${variant} ${className}`}>{icon && <Icon name={icon}/>}<span>{children}</span></button>;
}

function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "success" | "warning" | "danger" | "info" | "neutral" | "purple" }) {
  return <span className={`badge badge-${tone}`}><span className="badge-dot"/>{children}</span>;
}

function Field({ label, placeholder, type = "text", value, onChange, readOnly, required, autoComplete, inputMode, maxLength }: {
  label: string; placeholder?: string; type?: string; value?: string; onChange?: (v: string) => void; readOnly?: boolean;
  required?: boolean; autoComplete?: string; inputMode?: "numeric" | "text" | "email"; maxLength?: number;
}) {
  return <label className="field"><span>{label}</span><input type={type} placeholder={placeholder} value={value ?? ""} onChange={e => onChange?.(e.target.value)} readOnly={readOnly} required={required} autoComplete={autoComplete} inputMode={inputMode} maxLength={maxLength}/></label>;
}

function Select({ label, value, onChange, children }: { label?: string; value?: string; onChange?: (v: string) => void; children: React.ReactNode }) {
  return <label className="field">{label && <span>{label}</span>}<select value={value} onChange={e => onChange?.(e.target.value)}>{children}</select></label>;
}

function Search({ placeholder = "Buscar eventos, artistas ou cidades...", value, onChange }: { placeholder?: string; value?: string; onChange?: (v: string) => void }) {
  return <label className="search"><Icon name="search"/><input placeholder={placeholder} value={value ?? ""} onChange={e => onChange?.(e.target.value)} aria-label={placeholder}/></label>;
}

function PageTitle({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle?: string; action?: React.ReactNode }) {
  return <div className="page-title"><div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</div>;
}

/* ---------- Formatação ---------- */

const brlFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const brl = (v: unknown) => brlFormat.format(Number(v) || 0);
const num = (v: unknown) => (Number(v) || 0).toLocaleString("pt-BR");
const longDate = (d: string | Date) => new Date(d).toLocaleDateString("pt-BR", { day: "2-digit", month: "long", year: "numeric" });
const weekday = (d: string | Date) => new Date(d).toLocaleDateString("pt-BR", { weekday: "long" });
const time = (d: string | Date) => new Date(d).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const dateTime = (d: string | Date) => `${new Date(d).toLocaleDateString("pt-BR")} às ${time(d)}`;
const dayMonth = (d?: string | Date | null) => {
  if (!d) return ["--", "---"];
  const date = new Date(d);
  return [String(date.getDate()).padStart(2, "0"), date.toLocaleDateString("pt-BR", { month: "short" }).replace(".", "").toUpperCase()];
};
const shortId = (id?: string) => (id ? `#${id.slice(0, 8).toUpperCase()}` : "");
const initials = (name?: string) => (name || "?").split(/\s+/).map(x => x[0]).slice(0, 2).join("").toUpperCase();

type Tone = "success" | "warning" | "danger" | "info" | "neutral" | "purple";
const ORDER_STATUS: Record<string, [string, Tone]> = {
  CRIADO: ["Criado", "neutral"], RESERVADO: ["Reservado", "info"], AGUARDANDO_PAGAMENTO: ["Aguardando pagamento", "warning"],
  PAGO: ["Pago", "success"], EXPIRADO: ["Expirado", "danger"], CANCELADO: ["Cancelado", "neutral"],
};
const TICKET_STATUS: Record<string, [string, Tone]> = { VALIDO: ["Válido", "success"], UTILIZADO: ["Utilizado", "neutral"], CANCELADO: ["Cancelado", "danger"] };
const EVENT_STATUS: Record<string, [string, Tone]> = { PUBLICADO: ["Publicado", "success"], RASCUNHO: ["Rascunho", "neutral"], ENCERRADO: ["Encerrado", "danger"] };
const ROLE_LABEL: Record<string, string> = { CLIENT: "Cliente", ORGANIZER: "Organizador", OPERATOR: "Operador", ADMIN: "Admin" };
const StatusBadge = ({ map, status }: { map: Record<string, [string, Tone]>; status: string }) => {
  const [label, tone] = map[status] || [status, "neutral"];
  return <Badge tone={tone}>{label}</Badge>;
};

const eventImages = [
  "https://images.unsplash.com/photo-1626125345510-4603468eedfb?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1582192903020-8a5e59dcdcf2?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1790172068736-a70dfbfa4f7e?auto=format&fit=crop&w=900&q=80",
  "https://images.unsplash.com/photo-1763962274119-1a0a0d418520?auto=format&fit=crop&w=900&q=80",
];
const imageOf = (event: any, i = 0) => event?.banner_url || eventImages[i % eventImages.length];

/* ---------- Estado global: navegação, sessão, fluxo de compra e notificações ---------- */

type Params = Record<string, string>;
interface Flow { eventId?: string; sessionId?: string; seats?: any[]; heldUntil?: string; orderId?: string; checkoutKey?: string; payAttempt?: number }
interface Notice { id: string; title: string; text: string; icon: IconName; tone: number; at: string; read?: boolean }
interface ToastData { title: string; text: string; tone?: "error" | "success" }

const ROLE_HOME: Record<Role, Page> = { CLIENT: "events", ORGANIZER: "organizer", OPERATOR: "operator", ADMIN: "admin" };
const ACCESS: Partial<Record<Page, Role[] | "auth">> = {
  reservation: "auth", checkout: "auth", processing: "auth", success: "auth", ticket: "auth", tickets: "auth", orders: "auth", order: "auth",
  organizer: ["ORGANIZER", "ADMIN"], "organizer-events": ["ORGANIZER", "ADMIN"], "create-event": ["ORGANIZER", "ADMIN"],
  "manage-seats": ["ORGANIZER", "ADMIN"], sales: ["ORGANIZER", "ADMIN"],
  operator: ["OPERATOR", "ADMIN"], admin: ["ADMIN"], "admin-users": ["ADMIN"], audit: ["ADMIN"],
};

interface AppState {
  page: Page; params: Params; user: AuthUser | null;
  go: (page: Page, params?: Params) => void;
  flow: Flow; setFlow: (f: Flow) => void;
  toast: (t: ToastData) => void;
  notices: Notice[]; markRead: () => void;
  logout: () => Promise<void>;
  live: boolean;
}
const AppContext = createContext<AppState>(null as unknown as AppState);
const useApp = () => useContext(AppContext);

function readHash(): { page: Page; params: Params } {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const params = Object.fromEntries(new URLSearchParams(query || ""));
  return { page: (path || "events") as Page, params };
}

function readFlow(): Flow {
  try { return JSON.parse(sessionStorage.getItem("pulsepass.flow") || "{}"); } catch { return {}; }
}

function useAsync<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState(s => ({ ...s, loading: true, error: undefined }));
    load().then(data => alive && setState({ data, loading: false }))
      .catch((err: Error) => alive && setState({ error: err.message, loading: false }));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick(t => t + 1) };
}

function useRealtime(listener: (m: RealtimeMessage) => void) {
  const ref = useRef(listener);
  ref.current = listener;
  useEffect(() => realtime.subscribe(m => ref.current(m)), []);
}

function Loading({ text = "Carregando..." }: { text?: string }) {
  return <div className="state-block" role="status"><span className="spinner"/><p>{text}</p></div>;
}

function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="state-block" role="alert"><span className="error-card-icon"><Icon name="x"/></span><strong>Não foi possível carregar</strong><p>{message}</p>{onRetry && <Button variant="outline" onClick={onRetry}>Tentar novamente</Button>}</div>;
}

function Empty({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) {
  return <div className="state-block"><span className="empty-illustration"><Icon name="search" size={28}/></span><strong>{title}</strong><p>{text}</p>{action}</div>;
}

function Async<T>({ state, children }: { state: { data?: T; error?: string; loading: boolean; reload: () => void }; children: (data: T) => React.ReactNode }) {
  if (state.error) return <ErrorState message={state.error} onRetry={state.reload}/>;
  if (state.loading && state.data === undefined) return <Loading/>;
  return <>{children(state.data as T)}</>;
}

/* ---------- Layout público ---------- */

function Header() {
  const { go, user, notices, markRead, logout } = useApp();
  const [mobile, setMobile] = useState(false);
  const [menu, setMenu] = useState<"notifications" | "user" | null>(null);
  const unread = notices.some(n => !n.read);
  const toggle = (m: "notifications" | "user") => { setMenu(menu === m ? null : m); if (m === "notifications") markRead(); };
  return <header className="topbar">
    <div className="header-inner">
      <Logo onClick={() => go("events")}/>
      <nav className={mobile ? "nav open" : "nav"}>
        <button onClick={() => {go("events"); setMobile(false)}}>Eventos</button>
        <button onClick={() => {go("orders"); setMobile(false)}}>Meus pedidos</button>
        <button onClick={() => {go("tickets"); setMobile(false)}}>Meus ingressos</button>
      </nav>
      <div className="header-search"/>
      <div className="header-actions">
        {user && <div className="notification-wrap">
          <button className="icon-btn" onClick={() => toggle("notifications")} aria-label="Notificações"><Icon name="bell"/>{unread && <span className="alert-dot"/>}</button>
          {menu === "notifications" && <NotificationMenu/>}
        </div>}
        {user ? <div className="notification-wrap">
          <button className="avatar-btn" onClick={() => toggle("user")}><span className="avatar">{initials(user.nome)}</span><span className="avatar-name">{user.nome}</span><Icon name="chevron" size={14}/></button>
          {menu === "user" && <div className="notification-menu user-menu"><div className="menu-head"><strong>{user.email}</strong><span>{ROLE_LABEL[user.role]}</span></div>
            {user.role !== "CLIENT" && <button className="menu-item" onClick={() => { setMenu(null); go(ROLE_HOME[user.role]); }}><Icon name="grid"/> Minha área</button>}
            <button className="menu-item" onClick={() => { setMenu(null); go("orders"); }}><Icon name="orders"/> Meus pedidos</button>
            <button className="menu-item" onClick={async () => { setMenu(null); await logout(); }}><Icon name="logout"/> Sair</button></div>}
        </div> : <Button variant="outline" onClick={() => go("login")}>Entrar</Button>}
        <button className="icon-btn mobile-menu" onClick={() => setMobile(!mobile)} aria-label="Menu"><Icon name={mobile ? "x" : "menu"}/></button>
      </div>
    </div>
  </header>;
}

function NotificationMenu() {
  const { notices } = useApp();
  return <div className="notification-menu">
    <div className="menu-head"><strong>Notificações</strong><span>{notices.length ? "Tempo real" : ""}</span></div>
    {notices.length === 0 && <div className="notification"><div><strong>Nada por aqui</strong><p>Avisos de pagamento, reserva e ingresso aparecem aqui assim que acontecem.</p></div></div>}
    {notices.slice(0, 6).map(n => <div className="notification" key={n.id}><span className={`notification-icon n${n.tone}`}><Icon name={n.icon}/></span><div><strong>{n.title}</strong><p>{n.text}</p><small>{time(n.at)}</small></div></div>)}
  </div>;
}

function Footer() {
  const { go } = useApp();
  return <footer><div className="footer-inner"><Logo onClick={() => go("events")}/><p>Bilhetagem segura para experiências inesquecíveis.</p><div><button onClick={() => go("states")}>Estados do sistema</button><button onClick={() => go("navigation")}>Navigation Map</button><button onClick={() => go("organizer")}>Área do organizador</button><button onClick={() => go("operator")}>Operação</button><button onClick={() => go("admin")}>Admin</button></div></div></footer>;
}

function PublicLayout({ children }: { children: React.ReactNode }) {
  return <><Header/>{children}<Footer/></>;
}

/* ---------- Catálogo ---------- */

function EventCard({ event, index, onClick }: { event: any; index: number; onClick: () => void }) {
  const [day, month] = dayMonth(event.proxima_sessao);
  const total = Number(event.assentos_total) || 0;
  const available = Number(event.assentos_disponiveis) || 0;
  const hot = total > 0 && available / total < 0.2;
  return <article className="event-card">
    <div className="event-image"><img src={imageOf(event, index)} alt={`Imagem do evento ${event.titulo}`}/>{hot && <span className="image-badge">{available ? "Últimos ingressos" : "Esgotado"}</span>}</div>
    <div className="event-content">
      <div className="event-date"><strong>{day}</strong><span>{month}</span></div>
      <div className="event-info">{event.categoria && <span className="category">{event.categoria}</span>}<h2>{event.titulo}</h2>{event.proxima_sessao && <p><Icon name="clock" size={15}/>{time(event.proxima_sessao)}</p>}<p><Icon name="pin" size={15}/>{event.local}</p><div className="event-bottom"><span>{event.preco_minimo ? <>A partir de <strong>{brl(event.preco_minimo)}</strong></> : "Em breve"}</span><Button variant="outline" onClick={onClick}>Ver evento</Button></div></div>
    </div>
  </article>;
}

function EventsPage() {
  const { go } = useApp();
  const state = useAsync(() => api.events(), []);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [sort, setSort] = useState("date");
  useEffect(() => { api.telemetry("page_view", { page: "events" }); }, []);

  const events = state.data || [];
  const categories = [...new Set(events.map(e => e.categoria).filter(Boolean))];
  const filtered = events
    .filter(e => !category || e.categoria === category)
    .filter(e => `${e.titulo} ${e.local}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === "price" ? Number(a.preco_minimo) - Number(b.preco_minimo) : String(a.proxima_sessao).localeCompare(String(b.proxima_sessao)));
  const next = events[0];

  return <main>
    <section className="hero">
      <div className="hero-content"><Badge tone="purple">Agenda 2026/2027</Badge><h1>Viva o evento.<br/>A gente cuida do acesso.</h1><p>Descubra grandes experiências e garanta seu lugar com segurança, transparência e praticidade.</p><Search value={query} onChange={setQuery}/>{categories.length > 0 && <div className="quick-search"><span>Categorias:</span>{categories.map(c => <button key={c} onClick={() => setCategory(c === category ? "" : c)}>{c}</button>)}</div>}</div>
      <div className="hero-visual"><img src={imageOf(next)} alt="Público em grande evento"/>{next && <div className="floating-ticket"><span className="ft-icon"><Icon name="ticket"/></span><div><small>Próximo evento</small><strong>{next.titulo}</strong>{next.proxima_sessao && <span>{longDate(next.proxima_sessao)}</span>}</div></div>}</div>
    </section>
    <section className="content-section">
      <PageTitle title="Encontre seu próximo evento" subtitle="Ingressos com reserva garantida por 10 minutos."/>
      <div className="filters"><Select value={category} onChange={setCategory}><option value="">Todas as categorias</option>{categories.map(c => <option key={c}>{c}</option>)}</Select><span className="filter-spacer"/><Select value={sort} onChange={setSort}><option value="date">Data mais próxima</option><option value="price">Menor preço</option></Select></div>
      <Async state={state}>{() => filtered.length === 0
        ? <Empty title="Não encontramos eventos." text="Tente remover filtros ou buscar por outro termo." action={<Button variant="outline" onClick={() => { setQuery(""); setCategory(""); }}>Limpar filtros</Button>}/>
        : <div className="event-grid">{filtered.map((e, i) => <EventCard key={e.id} event={e} index={i} onClick={() => go("event", { eventId: e.id })}/>)}</div>}</Async>
    </section>
  </main>;
}

function EventDetails() {
  const { go, params } = useApp();
  const state = useAsync(() => api.event(params.eventId), [params.eventId]);
  const [sessionId, setSessionId] = useState("");
  useEffect(() => { if (params.eventId) api.telemetry("event_viewed", { eventId: params.eventId }); }, [params.eventId]);

  return <main className="content-section detail-page"><Async state={state}>{(event: any) => {
    const sessions: any[] = event.sessoes || [];
    const session = sessions.find(s => s.id === sessionId) || sessions[0];
    const lots = (event.lotes || []).filter((l: any) => !session || l.sessao_id === session.id);
    const available = lots.reduce((acc: number, l: any) => acc + Number(l.assentos_disponiveis || 0), 0);
    return <>
      <div className="breadcrumbs"><button onClick={() => go("events")}>Eventos</button><Icon name="chevron" size={14}/><span>{event.titulo}</span></div>
      <div className="event-banner"><img src={imageOf(event)} alt={event.titulo}/><div className="banner-overlay"><Badge tone={available ? "success" : "neutral"}>{available ? "Vendas abertas" : "Esgotado"}</Badge><h1>{event.titulo}</h1></div></div>
      <div className="detail-layout">
        <div className="detail-main">
          <div className="detail-facts">{session && <div><Icon name="calendar"/><span><small>Data e horário</small><strong>{longDate(session.data_inicio)}</strong><p>{weekday(session.data_inicio)}, às {time(session.data_inicio)}</p></span></div>}<div><Icon name="pin"/><span><small>Local</small><strong>{event.local}</strong></span></div></div>
          <hr/><h2>Sobre o evento</h2><p>{event.descricao || "O organizador ainda não publicou a descrição."}</p>
          <div className="organizer-row"><span className="avatar org">{initials(event.organizador_nome)}</span><div><small>Organizado por</small><strong>{event.organizador_nome}</strong><p>Organizador cadastrado na plataforma</p></div></div>
        </div>
        <aside className="ticket-options"><h2>Escolha seu ingresso</h2>
          {sessions.length > 1 && <Select label="Sessão" value={session?.id} onChange={setSessionId}>{sessions.map(s => <option key={s.id} value={s.id}>{dateTime(s.data_inicio)}</option>)}</Select>}
          <p>Lotes desta sessão</p>
          {lots.length === 0 && <p>Nenhum lote cadastrado para esta sessão.</p>}
          {lots.map((l: any) => { const left = Number(l.assentos_disponiveis || 0); return <div className={`ticket-option ${left ? "" : "disabled"}`} key={l.id}><span><strong>{l.nome}</strong><small>{num(left)} disponíveis</small></span><span><strong>{brl(l.preco_base)}</strong><Badge tone={!left ? "neutral" : left < 10 ? "warning" : "success"}>{!left ? "Esgotado" : left < 10 ? "Poucos ingressos" : "Disponível"}</Badge></span></div>; })}
          <Button className="full" disabled={!session || !available} onClick={() => go("seats", { eventId: event.id, sessionId: session.id })}>Escolher assentos <Icon name="arrow"/></Button><small className="secure-note"><Icon name="shield" size={15}/> Compra segura e reserva por 10 minutos</small>
        </aside>
      </div>
    </>;
  }}</Async></main>;
}

/* ---------- Mapa de assentos ---------- */

type SeatState = "available" | "selected" | "reserved" | "sold" | "blocked";
const MAX_SEATS = 6;

function seatState(seat: any, selected: Set<string>, userId?: string): SeatState {
  if (selected.has(seat.id)) return "selected";
  if (seat.status === "SOLD") return "sold";
  if (seat.status === "BLOCKED") return "blocked";
  if (seat.status === "HELD") return seat.reserved_by_user_id && seat.reserved_by_user_id === userId ? "selected" : "reserved";
  return "available";
}

function SeatMap({ seats, selected = new Set(), userId, admin = false, onSelect }: { seats: any[]; selected?: Set<string>; userId?: string; admin?: boolean; onSelect?: (seat: any, state: SeatState) => void }) {
  const sectors = useMemo(() => {
    const bySector = new Map<string, Map<string, any[]>>();
    for (const seat of seats) {
      if (!bySector.has(seat.setor)) bySector.set(seat.setor, new Map());
      const rows = bySector.get(seat.setor)!;
      if (!rows.has(seat.linha)) rows.set(seat.linha, []);
      rows.get(seat.linha)!.push(seat);
    }
    return [...bySector.entries()].map(([name, rows]) => ({ name, rows: [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([row, list]) => ({ row, list: list.sort((a, b) => a.numero - b.numero) })) }));
  }, [seats]);

  if (!seats.length) return <Empty title="Mapa vazio" text="Esta sessão ainda não tem assentos cadastrados."/>;
  return <div className="seat-map">
    <div className="stage"><span>PALCO</span></div>
    {sectors.map(sector => <div className="seat-sector" key={sector.name}>
      <div className="sector-title">{sector.name.toUpperCase()} · {brl(sector.rows[0]?.list[0]?.preco)}</div>
      <div className="seat-rows">{sector.rows.map(({ row, list }) => <div className="seat-row" key={row}><span>{row}</span>{list.map(seat => {
        const state = seatState(seat, selected, userId);
        return <button key={seat.id} title={`${sector.name} ${row}${seat.numero}: ${state}`} aria-label={`Assento ${row}${seat.numero}, ${state}`} onClick={() => onSelect?.(seat, state)} className={`seat ${state}`}>{seat.numero}</button>;
      })}<span>{row}</span></div>)}</div>
    </div>)}
    <div className="seat-legend">{[["available","Disponível"],["selected", admin ? "Reservado pelo cliente" : "Selecionado"],["reserved","Reservado"],["sold","Vendido"],["blocked",admin ? "Bloqueado" : "Indisponível"]].map(x => <span key={x[0]}><i className={x[0]}/>{x[1]}</span>)}</div>
  </div>;
}

function applySeatUpdate(seats: any[], message: RealtimeMessage): any[] {
  if (message.type !== "SEAT_UPDATED") return seats;
  return seats.map(s => s.id === message.payload.seatId ? { ...s, status: message.payload.status, reserved_by_user_id: message.payload.status === "HELD" ? s.reserved_by_user_id || "outro" : null } : s);
}

function SeatsPage() {
  const { go, params, user, setFlow, toast } = useApp();
  const eventState = useAsync(() => api.event(params.eventId), [params.eventId]);
  const seatState_ = useAsync(() => api.seats(params.sessionId), [params.sessionId]);
  const [seats, setSeats] = useState<any[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (seatState_.data) setSeats(seatState_.data); }, [seatState_.data]);
  useRealtime(message => {
    if (message.type !== "SEAT_UPDATED" || message.payload.sessionId && message.payload.sessionId !== params.sessionId) return;
    setSeats(current => applySeatUpdate(current, message));
    if (message.payload.status !== "AVAILABLE" && selected.has(message.payload.seatId)) {
      setSelected(s => { const n = new Set(s); n.delete(message.payload.seatId); return n; });
      toast({ title: "Assento indisponível", text: "Um dos assentos selecionados acabou de ser reservado por outra pessoa." });
    }
  });

  const choose = (seat: any, state: SeatState) => {
    if (state === "reserved" || state === "sold" || state === "blocked") { toast({ title: "Assento indisponível", text: "Este assento não está mais disponível." }); return; }
    const next = new Set(selected);
    if (next.has(seat.id)) next.delete(seat.id);
    else if (next.size >= MAX_SEATS) { toast({ title: "Limite atingido", text: `Você pode reservar até ${MAX_SEATS} assentos por pedido.` }); return; }
    else { next.add(seat.id); api.telemetry("seat_selected", { seatId: seat.id }); }
    setSelected(next);
  };

  const chosen = seats.filter(s => selected.has(s.id));
  const total = chosen.reduce((acc, s) => acc + Number(s.preco), 0);

  const reserve = async () => {
    if (!user) { go("login", { next: "seats", eventId: params.eventId, sessionId: params.sessionId }); return; }
    setBusy(true);
    const held: any[] = [];
    try {
      for (const seat of chosen) {
        const result = await api.reserveSeat(seat.id);
        held.push({ ...seat, heldUntil: result.heldUntil });
      }
      const heldUntil = held.map(h => h.heldUntil).sort()[0];
      setFlow({ eventId: params.eventId, sessionId: params.sessionId, seats: held, heldUntil, checkoutKey: generateUUID(), payAttempt: 0 });
      go("reservation");
    } catch (err) {
      // Reserva parcial não interessa ao cliente: devolve o que já tinha conseguido.
      await Promise.all(held.map(h => api.releaseSeat(h.id).catch(() => undefined)));
      toast({ title: "Não foi possível reservar", text: (err as Error).message });
      setSelected(new Set());
      seatState_.reload();
    } finally {
      setBusy(false);
    }
  };

  const event = eventState.data;
  return <main className="content-section seat-page">
    <div className="breadcrumbs"><button onClick={() => go("event", { eventId: params.eventId })}>{event?.titulo || "Evento"}</button><Icon name="chevron" size={14}/><span>Escolher assentos</span></div>
    <PageTitle title="Escolha seus assentos" subtitle={`Selecione até ${MAX_SEATS} assentos disponíveis. O mapa é atualizado em tempo real.`}/>
    <div className="seat-layout"><div className="map-card"><div className="map-toolbar"><div><strong>{event?.titulo}</strong><span>{event?.local}</span></div></div><Async state={seatState_}>{() => <SeatMap seats={seats} selected={selected} userId={user?.id} onSelect={choose}/>}</Async></div>
      <aside className="selection-summary"><span className="summary-icon"><Icon name="ticket"/></span><h2>{chosen.length ? `${chosen.length} assento${chosen.length > 1 ? "s" : ""}` : "Nenhum assento"}</h2><p>{event?.titulo}</p>
        <div className="summary-lines">{chosen.map(s => <div key={s.id}><span>{s.setor} · {s.linha}{s.numero}</span><strong>{brl(s.preco)}</strong></div>)}<div className="price"><span>Total</span><strong>{brl(total)}</strong></div></div>
        <Button className="full" disabled={!chosen.length || busy} onClick={reserve}>{busy ? "Reservando..." : user ? "Reservar assentos" : "Entrar para reservar"}</Button><small>A reserva vale por 10 minutos.</small></aside>
    </div>
  </main>;
}

/* ---------- Reserva, checkout e pagamento ---------- */

function Countdown({ until, compact = false, onExpire }: { until?: string; compact?: boolean; onExpire?: () => void }) {
  const remaining = () => Math.max(0, Math.floor(((until ? new Date(until).getTime() : Date.now()) - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(remaining);
  const expired = useRef(false);
  useEffect(() => {
    const id = setInterval(() => {
      const left = remaining();
      setSeconds(left);
      if (left === 0 && !expired.current) { expired.current = true; onExpire?.(); }
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [until]);
  const value = `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  return <div className={compact ? "countdown compact" : "countdown"} role="timer" aria-live="off"><span className="clock-icon"><Icon name="clock"/></span><div><small>{compact ? "Reserva expira em" : "Tempo restante da reserva"}</small><strong>{value}</strong>{!compact && <span>restantes</span>}</div></div>;
}

function OrderSummary({ event, seats, total }: { event?: any; seats: any[]; total: number }) {
  const session = event?.sessoes?.[0];
  return <div className="order-summary"><div className="mini-event"><img src={imageOf(event)} alt={event?.titulo || "Evento"}/><div><strong>{event?.titulo || event?.evento_titulo}</strong>{(session || event?.sessao_inicio) && <span>{dateTime(session?.data_inicio || event?.sessao_inicio)}</span>}<span>{event?.local || event?.evento_local}</span></div></div><div className="summary-lines">{seats.map(s => <div key={s.id || s.seatId}><span>{s.setor} · Fileira {s.linha} · Assento {s.numero}</span><strong>{brl(s.preco)}</strong></div>)}<hr/><div className="total"><span>Total</span><strong>{brl(total)}</strong></div></div></div>;
}

function Modal({ title, text, action, onAction, onClose }: { title: string; text: string; action: string; onAction: () => void; onClose: () => void }) {
  return <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}><div className="modal"><button className="modal-close" onClick={onClose} aria-label="Fechar"><Icon name="x"/></button><span className="modal-icon"><Icon name="clock"/></span><h2>{title}</h2><p>{text}</p><Button className="full" onClick={onAction}>{action}</Button></div></div>;
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function Reservation() {
  const { go, flow, setFlow, toast } = useApp();
  const eventState = useAsync(() => (flow.eventId ? api.event(flow.eventId) : Promise.resolve(null)), [flow.eventId]);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState(false);
  const seats = flow.seats || [];
  useRealtime(m => { if (m.type === "RESERVATION_EXPIRED" && seats.some(s => s.id === m.payload.seatId)) setExpired(true); });

  if (!seats.length) return <main className="narrow-page"><Empty title="Nenhuma reserva ativa" text="Escolha seus assentos para iniciar uma compra." action={<Button onClick={() => go("events")}>Ver eventos</Button>}/></main>;

  const proceed = async () => {
    setBusy(true);
    try {
      // A projeção de reservas do serviço de pedidos é atualizada pelo Kafka; logo após reservar pode faltar um instante.
      for (let attempt = 1; ; attempt++) {
        try {
          const order = await api.checkout(seats.map(s => s.id), flow.checkoutKey || generateUUID());
          setFlow({ ...flow, orderId: order.orderId });
          go("checkout");
          return;
        } catch (err) {
          if (!(err instanceof ApiError) || err.code !== "RESERVA_NAO_ENCONTRADA" || attempt >= 5) throw err;
          await sleep(1000);
        }
      }
    } catch (err) {
      toast({ title: "Não foi possível criar o pedido", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    await Promise.all(seats.map(s => api.releaseSeat(s.id).catch(() => undefined)));
    setFlow({});
    go("seats", { eventId: flow.eventId!, sessionId: flow.sessionId! });
  };

  const total = seats.reduce((acc, s) => acc + Number(s.preco), 0);
  return <main className="narrow-page"><div className="success-heading"><span className="success-icon"><Icon name="check"/></span><Badge tone="success">Reserva ativa</Badge><h1>Assentos reservados temporariamente</h1><p>Seus lugares estão garantidos enquanto você finaliza a compra.</p></div><Countdown until={flow.heldUntil} onExpire={() => setExpired(true)}/>
    <div className="reservation-card"><OrderSummary event={eventState.data} seats={seats} total={total}/><div className="reservation-actions"><Button className="full" disabled={busy} onClick={proceed}>{busy ? "Criando pedido..." : "Continuar para o checkout"} <Icon name="arrow"/></Button><Button className="full" variant="ghost" disabled={busy} onClick={cancel}>Cancelar reserva</Button><small><Icon name="shield"/> Seus dados estão protegidos.</small></div></div>
    {expired && <Modal title="Reserva expirada" text="O tempo da sua reserva terminou e os assentos foram liberados." action="Escolher outros assentos" onAction={() => { setFlow({}); go("seats", { eventId: flow.eventId!, sessionId: flow.sessionId! }); }} onClose={() => setExpired(false)}/>}
  </main>;
}

function Checkout() {
  const { go, flow, setFlow, user, toast } = useApp();
  const orderState = useAsync(() => (flow.orderId ? api.order(flow.orderId) : Promise.reject(new Error("Nenhum pedido em andamento."))), [flow.orderId]);
  const [method, setMethod] = useState<"card" | "pix">("card");
  const [card, setCard] = useState({ number: "", name: "", expiry: "", cvv: "" });
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => { api.telemetry("checkout_started", { orderId: flow.orderId }); }, [flow.orderId]);

  const pay = async () => {
    const digits = card.number.replace(/\D/g, "");
    if (method === "card" && digits.length < 13) { toast({ title: "Cartão incompleto", text: "Informe o número do cartão." }); return; }
    setBusy(true);
    const attempt = (flow.payAttempt || 0) + 1;
    try {
      // Só os 4 últimos dígitos saem do navegador: o gateway é simulado e não recebe dados de cartão.
      await api.pay(flow.orderId!, method === "card" ? "CARTAO_CREDITO" : "PIX", method === "card" ? digits.slice(-4) : undefined, `pay-${flow.orderId}-${attempt}`);
      setFlow({ ...flow, payAttempt: attempt });
      go("processing", { orderId: flow.orderId! });
    } catch (err) {
      setFlow({ ...flow, payAttempt: attempt });
      toast({ title: "Pagamento não iniciado", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return <main className="content-section checkout-page"><Async state={orderState}>{(order: any) => <>
    <div className="checkout-head"><div><div className="breadcrumbs"><button onClick={() => go("order", { orderId: order.id })}>Pedido {shortId(order.id)}</button><Icon name="chevron" size={14}/><span>Checkout</span></div><h1>Finalize sua compra</h1></div><Countdown compact until={order.expires_at} onExpire={() => setExpired(true)}/></div>
    <div className="checkout-layout"><div className="checkout-form">
      <section className="form-card"><div className="number-title"><span>1</span><div><h2>Dados do comprador</h2><p>O ingresso será emitido para esta conta.</p></div></div><div className="form-grid"><Field label="Nome completo" value={user?.nome} readOnly/><Field label="E-mail" value={user?.email} readOnly/></div></section>
      <section className="form-card"><div className="number-title"><span>2</span><div><h2>Pagamento</h2><p>Ambiente de demonstração: nada é cobrado. Cartão com final 0002 simula recusa.</p></div></div><div className="payment-tabs"><button className={method === "card" ? "active" : ""} onClick={() => setMethod("card")}><Icon name="card"/> Cartão</button><button className={method === "pix" ? "active" : ""} onClick={() => setMethod("pix")}><span className="pix-shape"/> PIX</button></div>
        {method === "card" ? <div className="form-grid"><div className="wide"><Field label="Número do cartão" placeholder="0000 0000 0000 0000" inputMode="numeric" autoComplete="cc-number" maxLength={19} value={card.number} onChange={v => setCard({ ...card, number: v })}/></div><Field label="Nome impresso no cartão" placeholder="Como aparece no cartão" autoComplete="cc-name" value={card.name} onChange={v => setCard({ ...card, name: v })}/><div className="two-fields"><Field label="Validade" placeholder="MM/AA" autoComplete="cc-exp" value={card.expiry} onChange={v => setCard({ ...card, expiry: v })}/><Field label="CVV" placeholder="000" inputMode="numeric" autoComplete="cc-csc" maxLength={4} value={card.cvv} onChange={v => setCard({ ...card, cvv: v })}/></div></div> : <div className="pix-box"><span className="pix-shape large"/><div><strong>Pagamento instantâneo via PIX</strong><p>A confirmação chega em poucos segundos.</p></div></div>}
      </section>
    </div><aside className="checkout-summary"><h2>Resumo do pedido</h2><OrderSummary event={order} seats={order.itens || []} total={Number(order.valor_total)}/><Button className="full" disabled={busy || !["RESERVADO", "AGUARDANDO_PAGAMENTO"].includes(order.status)} onClick={pay}>{busy ? "Enviando..." : "Finalizar pagamento"}</Button><small><Icon name="shield"/> Pedido protegido por Idempotency-Key</small></aside></div>
    {expired && <Modal title="Reserva expirada" text="O prazo de 10 minutos terminou e os assentos foram liberados." action="Voltar aos eventos" onAction={() => { setFlow({}); go("events"); }} onClose={() => setExpired(false)}/>}
  </>}</Async></main>;
}

function Processing() {
  const { go, params, setFlow } = useApp();
  const [step, setStep] = useState<"payment" | "ticket">("payment");
  const [failure, setFailure] = useState<string | null>(null);
  const [slow, setSlow] = useState(false);
  const orderId = params.orderId;

  const check = useCallback(async () => {
    const order = await api.order(orderId).catch(() => null);
    if (!order) return;
    const last = (order.pagamentos || []).at(-1);
    if (order.status === "PAGO") setStep("ticket");
    if (order.status === "PAGO" && order.ingressos?.length) { setFlow({}); go("success", { orderId }); }
    else if (order.status === "EXPIRADO" || order.status === "CANCELADO") setFailure("O pedido expirou antes da confirmação do pagamento.");
    else if (last && last.status === "RECUSADO") setFailure("O pagamento foi recusado pelo gateway.");
    else if (last && last.status === "ESTORNADO") setFailure("O pagamento chegou depois do prazo da reserva e foi estornado.");
  }, [orderId, go, setFlow]);

  useRealtime(m => {
    if (m.payload?.orderId !== orderId) return;
    if (m.type === "PAYMENT_UPDATED" && m.payload.status === "APROVADO") setStep("ticket");
    if (m.type === "PAYMENT_UPDATED" && m.payload.status !== "APROVADO") check();
    if (m.type === "TICKET_ISSUED") check();
  });
  useEffect(() => {
    const poll = setInterval(check, 2500);
    const timer = setTimeout(() => setSlow(true), 45000);
    return () => { clearInterval(poll); clearTimeout(timer); };
  }, [check]);

  if (failure) return <main className="state-page"><div className="error-card"><span className="error-card-icon"><Icon name="card"/></span><Badge tone="danger">Pagamento não concluído</Badge><h3>{failure}</h3><p>Se a reserva ainda estiver valendo, você pode tentar outra forma de pagamento.</p><div className="button-row"><Button onClick={() => go("checkout")}>Tentar novamente</Button><Button variant="outline" onClick={() => go("order", { orderId })}>Ver pedido</Button></div></div></main>;
  return <main className="state-page" aria-live="polite"><div className="spinner"/><h1>Estamos processando seu pagamento</h1><p>{slow ? "Está demorando mais que o normal. Você pode acompanhar em Meus pedidos." : "Isso pode levar alguns segundos. Não feche esta página."}</p><div className="processing-steps"><span className="done"><Icon name="check"/> Dados enviados</span><i/><span className={step === "payment" ? "active" : "done"}>{step === "payment" ? <span className="mini-spinner"/> : <Icon name="check"/>} Validando pagamento</span><i/><span className={step === "ticket" ? "active" : ""}>{step === "ticket" ? <span className="mini-spinner"/> : <Icon name="ticket"/>} Emitindo ingresso</span></div>{slow && <Button variant="outline" onClick={() => go("orders")}>Ir para Meus pedidos</Button>}</main>;
}

function Success() {
  const { go, params, user } = useApp();
  const state = useAsync(() => api.order(params.orderId), [params.orderId]);
  return <main className="state-page success-page"><Async state={state}>{(order: any) => <>
    <div className="success-ring"><Icon name="check" size={42}/></div><Badge tone="success">Compra concluída</Badge><h1>Pagamento confirmado!</h1><p>Seu ingresso já está disponível. Enviamos o comprovante e o PDF para <strong>{user?.email}</strong>.</p>
    <div className="confirmation-card"><div className="order-number"><span>Pedido</span><strong>{shortId(order.id)}</strong></div><div className="mini-event"><img src={imageOf(order)} alt={order.evento_titulo}/><div><strong>{order.evento_titulo}</strong>{order.sessao_inicio && <span>{longDate(order.sessao_inicio)} · {time(order.sessao_inicio)}</span>}<span>{(order.itens || []).map((i: any) => `${i.setor} ${i.linha}${i.numero}`).join(", ")}</span></div></div><div className="paid"><span>Valor pago</span><strong>{brl(order.valor_total)}</strong></div></div>
    <div className="button-row">{order.ingressos?.[0] && <Button onClick={() => go("ticket", { ticketId: order.ingressos[0].id })} icon="ticket">Ver ingresso</Button>}<Button variant="outline" onClick={() => go("orders")}>Ver meus pedidos</Button></div>
  </>}</Async></main>;
}

/* ---------- Ingressos e pedidos ---------- */

function TicketPage() {
  const { go, params, toast } = useApp();
  const state = useAsync(() => api.ticket(params.ticketId), [params.ticketId]);
  return <main className="ticket-page"><Async state={state}>{(t: any) => <>
    <div className="breadcrumbs"><button onClick={() => go("tickets")}>Meus ingressos</button><Icon name="chevron" size={14}/><span>Ingresso {t.codigo_resgate}</span></div><PageTitle title="Seu ingresso" subtitle="Apresente o QR Code na entrada do evento."/>
    <div className="digital-ticket"><div className="ticket-top"><img src={imageOf(t)} alt={t.evento_titulo}/><div className="ticket-overlay"><Logo/><StatusBadge map={TICKET_STATUS} status={t.status}/><h2>{t.evento_titulo}</h2>{t.sessao_inicio && <span>{longDate(t.sessao_inicio).toUpperCase()} · {time(t.sessao_inicio)}</span>}</div></div><div className="ticket-body"><div className="ticket-details"><div><span>LOCAL</span><strong>{t.evento_local}</strong></div><div><span>SETOR</span><strong>{t.setor}</strong></div><div><span>FILEIRA</span><strong>{t.linha}</strong></div><div><span>ASSENTO</span><strong>{t.numero}</strong></div><div><span>TITULAR</span><strong>{t.titular_nome}</strong></div><div><span>CÓDIGO DE RESGATE</span><strong>{t.codigo_resgate}</strong></div></div><div className="qr-area"><img className="qr-img" src={t.qrCodeDataUrl} alt={`QR Code do ingresso ${t.codigo_resgate}`}/><strong>{t.codigo_resgate}</strong><span>Emitido em {dateTime(t.emitido_em)}</span></div></div></div>
    <div className="button-row center"><Button icon="download" onClick={() => api.downloadTicketPdf(t.id, `ingresso-${t.codigo_resgate}.pdf`).catch(err => toast({ title: "Falha no download", text: err.message }))}>Baixar PDF</Button><Button variant="outline" onClick={() => go("tickets")}>Voltar aos meus ingressos</Button></div><p className="ticket-note"><Icon name="shield"/> Este ingresso é pessoal. O QR Code é assinado digitalmente e vale para uma única entrada.</p>
  </>}</Async></main>;
}

function Tickets() {
  const { go } = useApp();
  const state = useAsync(() => api.tickets(), []);
  const [tab, setTab] = useState<"next" | "past">("next");
  useRealtime(m => { if (m.type === "TICKET_ISSUED") state.reload(); });
  const now = Date.now();
  const tickets = state.data || [];
  const upcoming = tickets.filter(t => !t.sessao_inicio || new Date(t.sessao_inicio).getTime() >= now);
  const past = tickets.filter(t => t.sessao_inicio && new Date(t.sessao_inicio).getTime() < now);
  const list = tab === "next" ? upcoming : past;
  return <main className="content-section"><PageTitle eyebrow="Sua agenda" title="Meus ingressos" subtitle="Acesse seus ingressos emitidos e eventos anteriores."/><div className="tabs"><button className={tab === "next" ? "active" : ""} onClick={() => setTab("next")}>Próximos eventos <span>{upcoming.length}</span></button><button className={tab === "past" ? "active" : ""} onClick={() => setTab("past")}>Eventos passados</button></div>
    <Async state={state}>{() => list.length === 0 ? <Empty title="Nenhum ingresso aqui" text="Ingressos aparecem assim que o pagamento é confirmado." action={<Button onClick={() => go("events")}>Ver eventos</Button>}/> : <div className="ticket-list">
      {list.map((t, i) => { const [day, month] = dayMonth(t.sessao_inicio); return <article className="ticket-card" key={t.id}><img src={imageOf(t, i)} alt={t.evento_titulo}/><div className="ticket-date"><strong>{day}</strong><span>{month}</span></div><div className="ticket-card-info"><StatusBadge map={TICKET_STATUS} status={t.status}/><h2>{t.evento_titulo}</h2><p><Icon name="pin"/>{t.evento_local}</p><span>{t.setor} · Fileira {t.linha} · Assento {t.numero}</span></div><Button variant="outline" onClick={() => go("ticket", { ticketId: t.id })}>Ver ingresso</Button></article>; })}
    </div>}</Async></main>;
}

function Orders() {
  const { go } = useApp();
  const state = useAsync(() => api.orders(), []);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  useRealtime(m => { if (m.type === "ORDER_UPDATED" || m.type === "PAYMENT_UPDATED") state.reload(); });
  const list = (state.data || []).filter(o => (!status || o.status === status) && `${o.id} ${o.evento_titulo}`.toLowerCase().includes(query.toLowerCase()));
  return <main className="content-section"><PageTitle eyebrow="Histórico" title="Meus pedidos" subtitle="Acompanhe compras, reservas e pagamentos."/><div className="table-tools"><Search placeholder="Buscar por evento ou pedido..." value={query} onChange={setQuery}/><Select value={status} onChange={setStatus}><option value="">Todos os status</option>{Object.entries(ORDER_STATUS).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</Select></div>
    <Async state={state}>{() => list.length === 0 ? <Empty title="Nenhum pedido" text="Seus pedidos aparecem aqui depois do checkout."/> : <div className="data-table"><div className="table-row head"><span>Pedido</span><span>Evento</span><span>Data da compra</span><span>Valor</span><span>Status</span><span/></div>{list.map(o => <div className="table-row" key={o.id}><strong>{shortId(o.id)}</strong><span>{o.evento_titulo}</span><span>{dateTime(o.criado_em)}</span><strong>{brl(o.valor_total)}</strong><StatusBadge map={ORDER_STATUS} status={o.status}/><button onClick={() => go("order", { orderId: o.id })}>Ver detalhes <Icon name="chevron"/></button></div>)}</div>}</Async></main>;
}

function OrderDetail() {
  const { go, params, flow, setFlow, toast } = useApp();
  const state = useAsync(() => api.order(params.orderId), [params.orderId]);
  const [busy, setBusy] = useState(false);
  useRealtime(m => { if (m.payload?.orderId === params.orderId) state.reload(); });

  return <main className="content-section narrow-content"><Async state={state}>{(order: any) => {
    const payments: any[] = order.pagamentos || [];
    const approved = payments.find(p => p.status === "APROVADO");
    const steps: { label: string; at?: string; fail?: boolean }[] = [{ label: "Pedido criado e assentos reservados", at: order.criado_em }];
    payments.forEach(p => steps.push({ label: p.status === "APROVADO" ? "Pagamento confirmado" : p.status === "RECUSADO" ? "Pagamento recusado" : p.status === "ESTORNADO" ? "Pagamento estornado" : "Pagamento iniciado", at: p.processado_em, fail: p.status === "RECUSADO" || p.status === "ESTORNADO" }));
    if (order.ingressos?.length) steps.push({ label: `${order.ingressos.length} ingresso(s) emitido(s)`, at: order.ingressos[0].emitido_em });
    if (order.status === "EXPIRADO" || order.status === "CANCELADO") steps.push({ label: order.status === "EXPIRADO" ? "Reserva expirada" : "Pedido cancelado", at: order.atualizado_em, fail: true });
    const open = ["RESERVADO", "AGUARDANDO_PAGAMENTO"].includes(order.status) && new Date(order.expires_at).getTime() > Date.now();
    const cancel = async () => { setBusy(true); try { await api.cancelOrder(order.id); state.reload(); } catch (err) { toast({ title: "Não foi possível cancelar", text: (err as Error).message }); } finally { setBusy(false); } };
    return <>
      <div className="breadcrumbs"><button onClick={() => go("orders")}>Meus pedidos</button><Icon name="chevron" size={14}/><span>{shortId(order.id)}</span></div><PageTitle title="Detalhes do pedido" subtitle={`Pedido ${shortId(order.id)}`} action={<StatusBadge map={ORDER_STATUS} status={order.status}/>}/>
      <div className="order-detail-grid"><div className="panel"><h2>Acompanhamento</h2><div className="timeline">{steps.map((s, i) => <div className={`timeline-step ${s.fail ? "fail" : ""}`} key={i}><span><Icon name={s.fail ? "x" : "check"}/></span><div><strong>{s.label}</strong>{s.at && <small>{dateTime(s.at)}</small>}</div></div>)}</div></div>
        <div><div className="panel"><h2>Resumo</h2><OrderSummary event={order} seats={order.itens || []} total={Number(order.valor_total)}/>{approved && <p className="ticket-note">Pago via {approved.metodo_pagamento === "PIX" ? "PIX" : "cartão"}</p>}</div>
          {order.status === "PAGO" && <Button className="full" onClick={() => go("tickets")}>Ver ingressos</Button>}
          {open && <div className="button-row"><Button onClick={() => { setFlow({ ...flow, orderId: order.id }); go("checkout"); }}>Continuar pagamento</Button><Button variant="ghost" disabled={busy} onClick={cancel}>Cancelar pedido</Button></div>}
        </div></div>
    </>;
  }}</Async></main>;
}

/* ---------- Autenticação ---------- */

function AuthPage({ signup = false }: { signup?: boolean }) {
  const { go, params } = useApp();
  const [form, setForm] = useState({ nome: "", email: "", senha: "", confirmar: "" });
  const [accepted, setAccepted] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (v: string) => setForm({ ...form, [k]: v });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (signup && form.senha !== form.confirmar) { setError("As senhas não conferem."); return; }
    if (signup && !accepted) { setError("Aceite os termos de uso para continuar."); return; }
    setBusy(true);
    try {
      const user = signup ? await auth.register(form.nome, form.email, form.senha) : await auth.login(form.email, form.senha);
      const { next, ...rest } = params;
      go((next as Page) || ROLE_HOME[user.role], rest);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return <main className="auth-page"><div className="auth-brand"><Logo onClick={() => go("events")}/><div><Badge tone="purple">Eventos que pulsam</Badge><h1>Seu acesso a grandes experiências começa aqui.</h1><p>Descubra, reserve e viva momentos inesquecíveis com tranquilidade.</p></div><small>PulsePass · Projeto acadêmico</small></div><div className="auth-panel"><form className="auth-box" onSubmit={submit}><Logo onClick={() => go("events")}/><h1>{signup ? "Crie sua conta" : "Entre na sua conta"}</h1><p>{signup ? "Preencha seus dados para começar." : "Acesse seus ingressos, reservas e pedidos."}</p>
    {error && <div className="form-error" role="alert">{error}</div>}
    {signup && <Field label="Nome completo" placeholder="Seu nome" value={form.nome} onChange={set("nome")} autoComplete="name" required/>}<Field label="E-mail" type="email" placeholder="voce@email.com" value={form.email} onChange={set("email")} autoComplete="email" required/><Field label="Senha" type="password" placeholder="Mínimo de 8 caracteres" value={form.senha} onChange={set("senha")} autoComplete={signup ? "new-password" : "current-password"} required/>{signup && <Field label="Confirmar senha" type="password" placeholder="Digite novamente" value={form.confirmar} onChange={set("confirmar")} autoComplete="new-password" required/>}
    {signup && <label className="check-field"><input type="checkbox" checked={accepted} onChange={e => setAccepted(e.target.checked)}/>Li e aceito os termos de uso</label>}
    <Button className="full" type="submit" disabled={busy}>{busy ? "Aguarde..." : signup ? "Criar conta" : "Entrar"}</Button><div className="auth-switch">{signup ? "Já possui uma conta?" : "Ainda não possui uma conta?"}<button type="button" onClick={() => go(signup ? "login" : "signup", params)}>{signup ? "Entrar" : "Cadastre-se"}</button></div>
    {!signup && <p className="demo-hint">Contas de demonstração (senha <code>pulsepass123</code>): lucas@cliente.com, organizador@arenapoa.com.br, portaria@arenapoa.com.br, admin@pulsepass.com</p>}
  </form></div></main>;
}

/* ---------- Áreas de organizador, operação e administração ---------- */

const organizerNav: [IconName, string, Page][] = [["grid","Dashboard","organizer"],["calendar","Eventos","organizer-events"],["plus","Criar evento","create-event"]];
const operatorNav: [IconName, string, Page][] = [["grid","Central operacional","operator"]];
const adminNav: [IconName, string, Page][] = [["grid","Dashboard","admin"],["users","Usuários","admin-users"],["calendar","Eventos","organizer-events"],["shield","Auditoria","audit"]];
type Area = "organizer" | "operator" | "admin";

function Sidebar({ role, page, mobileOpen, setMobileOpen }: { role: Area; page: Page; mobileOpen: boolean; setMobileOpen: (v: boolean) => void }) {
  const { go, user, logout } = useApp();
  const items = role === "organizer" ? organizerNav : role === "operator" ? operatorNav : adminNav;
  return <aside className={`sidebar ${mobileOpen ? "open" : ""}`}><Logo onClick={() => go("events")}/><div className="workspace-label">{role === "organizer" ? "ORGANIZADOR" : role === "operator" ? "OPERAÇÃO" : "ADMINISTRAÇÃO"}</div><nav>{items.map(i => <button className={page === i[2] ? "active" : ""} key={i[1]} onClick={() => {go(i[2]); setMobileOpen(false)}}><Icon name={i[0]}/>{i[1]}</button>)}</nav><div className="sidebar-bottom"><button onClick={() => go("events")}><Icon name="arrow"/>Ir para área pública</button><button onClick={logout}><Icon name="logout"/>Sair</button><div className="side-user"><span className="avatar">{initials(user?.nome)}</span><div><strong>{user?.nome}</strong><span>{ROLE_LABEL[user?.role || ""]}</span></div></div></div></aside>;
}

function DashboardShell({ role, page, children }: { role: Area; page: Page; children: React.ReactNode }) {
  const { user, live } = useApp();
  const [mobileOpen, setMobileOpen] = useState(false);
  return <div className="dashboard-shell"><Sidebar role={role} page={page} mobileOpen={mobileOpen} setMobileOpen={setMobileOpen}/><div className="dashboard-main"><header className="dash-header"><button className="icon-btn dash-menu" onClick={() => setMobileOpen(true)} aria-label="Abrir menu"><Icon name="menu"/></button><div><strong>{user?.nome}</strong><span>{role === "organizer" ? "Workspace do organizador" : role === "operator" ? "Monitoramento em tempo real" : "Controle da plataforma"}</span></div><div><Badge tone={live ? "success" : "warning"}>{live ? "Tempo real conectado" : "Reconectando"}</Badge><span className="avatar">{initials(user?.nome)}</span></div></header><main className="dashboard-content">{children}</main></div></div>;
}

function Metric({ icon, label, value, delta, tone = "" }: { icon: IconName; label: string; value: string; delta?: string; tone?: string }) {
  return <div className="metric"><span className={`metric-icon ${tone}`}><Icon name={icon}/></span><div><span>{label}</span><strong>{value}</strong>{delta && <small>{delta}</small>}</div></div>;
}

/** Série diária dos últimos 30 dias (dias sem registro valem zero). */
function dailySeries(rows: { dia: string; valor?: unknown; ingressos?: unknown }[], field: "valor" | "ingressos" = "valor"): { points: number[]; labels: string[] } {
  const byDay = new Map(rows.map(r => [String(r.dia).slice(0, 10), Number(r[field]) || 0]));
  const points: number[] = [];
  const labels: string[] = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const key = d.toISOString().slice(0, 10);
    points.push(byDay.get(key) || 0);
    labels.push(d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short" }).replace(".", ""));
  }
  return { points, labels };
}

function SimpleChart({ points, labels, title }: { points: number[]; labels: string[]; title: string }) {
  const max = Math.max(1, ...points);
  const step = 600 / Math.max(1, points.length - 1);
  const y = (p: number) => 170 - (p / max) * 160;
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${i * step},${y(p)}`).join(" ");
  const ticks = [max, max * 2 / 3, max / 3, 0].map(v => (v >= 10 ? Math.round(v) : Math.round(v * 10) / 10).toLocaleString("pt-BR"));
  const xLabels = [0, 7, 14, 21, 29].map(i => labels[i]).filter(Boolean);
  if (points.every(p => p === 0)) return <Empty title="Sem dados no período" text="O gráfico se preenche conforme as vendas acontecem."/>;
  return <div className="chart" role="img" aria-label={title}><div className="chart-y">{ticks.map((t, i) => <span key={i}>{t}</span>)}</div><div className="chart-area"><div className="grid-lines"/><svg viewBox="0 0 600 180" preserveAspectRatio="none"><path d={`${line} L600,180 L0,180Z`} fill="var(--primary-soft)" stroke="none"/><path d={line} fill="none" stroke="var(--primary)" strokeWidth="3" vectorEffect="non-scaling-stroke"/></svg><div className="chart-x">{xLabels.map(l => <span key={l}>{l}</span>)}</div></div></div>;
}

function Donut({ percent, label }: { percent: number; label: string }) {
  return <div className="donut" style={{ background: `conic-gradient(var(--primary) 0 ${percent}%, #e9e9ef ${percent}%)` }}><div><strong>{Math.round(percent)}%</strong><span>{label}</span></div></div>;
}

function useOrganizerSeries(events: any[] | undefined) {
  return useAsync(async () => {
    if (!events?.length) return [];
    const sales = await Promise.all(events.slice(0, 8).map(e => api.eventSales(e.id).catch(() => null)));
    const merged = new Map<string, number>();
    sales.forEach(s => s?.vendasPorDia.forEach((d: any) => merged.set(String(d.dia).slice(0, 10), (merged.get(String(d.dia).slice(0, 10)) || 0) + Number(d.ingressos))));
    return [...merged.entries()].map(([dia, ingressos]) => ({ dia, ingressos }));
  }, [events]);
}

function OrganizerDashboard() {
  const { go, user } = useApp();
  const state = useAsync(() => api.organizerEvents(), []);
  const series = useOrganizerSeries(state.data);
  useRealtime(m => { if (m.type === "ACTIVITY" && /payment\.approved|reservation\./.test(m.payload.eventType)) state.reload(); });
  return <DashboardShell role="organizer" page="organizer"><Async state={state}>{(events: any[]) => {
    const sum = (k: string) => events.reduce((acc, e) => acc + Number(e[k] || 0), 0);
    const sold = sum("vendidos"), total = sum("assentos_total"), held = sum("reservados");
    const chart = dailySeries(series.data || [], "ingressos");
    return <>
      <PageTitle eyebrow="VISÃO GERAL" title={`Olá, ${user?.nome}`} subtitle="Acompanhe o desempenho dos seus eventos." action={<Button icon="plus" onClick={() => go("create-event")}>Criar evento</Button>}/>
      <div className="metrics-grid"><Metric icon="calendar" label="Eventos publicados" value={num(events.filter(e => e.status === "PUBLICADO").length)} delta={`${events.length} no total`}/><Metric icon="ticket" label="Ingressos vendidos" value={num(sold)}/><Metric icon="clock" label="Reservas ativas" value={num(held)} delta="Neste momento"/><Metric icon="chart" label="Receita" value={brl(sum("receita"))}/></div>
      <div className="dashboard-grid"><section className="panel chart-panel"><div className="panel-head"><div><h2>Ingressos emitidos por dia</h2><p>Últimos 30 dias</p></div></div><SimpleChart {...chart} title="Ingressos emitidos por dia nos últimos 30 dias"/></section><section className="panel performance"><h2>Ocupação geral</h2><Donut percent={total ? (sold / total) * 100 : 0} label="vendido"/><div className="legend-lines"><span><i/>Vendidos <strong>{num(sold)}</strong></span><span><i/>Disponíveis <strong>{num(total - sold - held)}</strong></span></div></section></div>
      <RecentEvents events={events}/>
    </>;
  }}</Async></DashboardShell>;
}

function RecentEvents({ events }: { events: any[] }) {
  const { go } = useApp();
  return <section className="panel recent"><div className="panel-head"><div><h2>Eventos recentes</h2><p>Desempenho dos principais eventos.</p></div><Button variant="ghost" onClick={() => go("organizer-events")}>Ver todos <Icon name="arrow"/></Button></div>
    {events.length === 0 ? <Empty title="Nenhum evento" text="Crie seu primeiro evento para começar a vender." action={<Button onClick={() => go("create-event")}>Criar evento</Button>}/> : <div className="data-table dashboard-table"><div className="table-row head"><span>Evento</span><span>Data</span><span>Vendidos</span><span>Ocupação</span><span>Status</span></div>{events.slice(0, 5).map((e, i) => { const pct = Number(e.assentos_total) ? Math.round((Number(e.vendidos) / Number(e.assentos_total)) * 100) : 0; return <div className="table-row" key={e.id}><span className="table-event"><img src={imageOf(e, i)} alt=""/><strong>{e.titulo}</strong></span><span>{e.proxima_sessao ? longDate(e.proxima_sessao) : "Sem sessão"}</span><strong>{num(e.vendidos)}</strong><span><i className="progress"><b style={{ width: `${pct}%` }}/></i>{pct}%</span><StatusBadge map={EVENT_STATUS} status={e.status}/></div>; })}</div>}
  </section>;
}

function OrganizerEvents() {
  const { go, user, toast } = useApp();
  const state = useAsync(() => api.organizerEvents(), []);
  const [query, setQuery] = useState("");
  const toggle = async (e: any) => {
    try { await api.setEventStatus(e.id, e.status === "PUBLICADO" ? "RASCUNHO" : "PUBLICADO"); state.reload(); }
    catch (err) { toast({ title: "Não foi possível alterar o status", text: (err as Error).message }); }
  };
  return <DashboardShell role={user?.role === "ADMIN" ? "admin" : "organizer"} page="organizer-events"><PageTitle eyebrow="GESTÃO" title={user?.role === "ADMIN" ? "Eventos da plataforma" : "Meus eventos"} subtitle="Crie, publique e acompanhe eventos." action={<Button icon="plus" onClick={() => go("create-event")}>Criar evento</Button>}/><div className="table-tools"><Search placeholder="Buscar eventos..." value={query} onChange={setQuery}/></div>
    <section className="panel"><Async state={state}>{(events: any[]) => { const list = events.filter(e => e.titulo.toLowerCase().includes(query.toLowerCase())); return list.length === 0 ? <Empty title="Nenhum evento" text="Use Criar evento para cadastrar o primeiro."/> : <div className="data-table event-admin-table"><div className="table-row head"><span>Evento</span><span>Data</span><span>Local</span><span>Assentos</span><span>Vendidos</span><span>Status</span><span>Ações</span></div>{list.map((e, i) => <div className="table-row" key={e.id}><span className="table-event"><img src={imageOf(e, i)} alt=""/><strong>{e.titulo}</strong></span><span>{e.proxima_sessao ? dateTime(e.proxima_sessao) : "Sem sessão"}</span><span>{e.local}</span><span>{num(e.assentos_total)}</span><strong>{num(e.vendidos)}</strong><StatusBadge map={EVENT_STATUS} status={e.status}/><span className="row-actions"><button onClick={() => go("sales", { eventId: e.id })} title="Ver vendas" aria-label="Ver vendas"><Icon name="chart"/></button><button onClick={() => toggle(e)} title={e.status === "PUBLICADO" ? "Voltar para rascunho" : "Publicar"} aria-label={e.status === "PUBLICADO" ? "Voltar para rascunho" : "Publicar"}><Icon name={e.status === "PUBLICADO" ? "x" : "check"}/></button><button onClick={() => go("manage-seats", { eventId: e.id })} title="Gerenciar assentos" aria-label="Gerenciar assentos"><Icon name="ticket"/></button></span></div>)}</div>; }}</Async></section></DashboardShell>;
}

function CreateEvent() {
  const { go, user, toast } = useApp();
  const [step, setStep] = useState(1);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({ titulo: "", descricao: "", categoria: "", banner_url: "", data: "", hora: "20:00", duracao: "3", local: "", cidade: "", lote: "Lote 1", preco: "120", quantidade: "60", fimVendas: "", setor: "Pista", fileiras: "6", porFileira: "10", publicar: true });
  const set = (k: keyof typeof f) => (v: string) => setF({ ...f, [k]: v });
  const labels = ["Informações básicas", "Data e local", "Ingressos", "Assentos"];
  const rows = Math.max(0, Math.min(26, Number(f.fileiras) || 0));
  const seats = rows * (Number(f.porFileira) || 0);

  const valid = [Boolean(f.titulo.trim()), Boolean(f.data && f.hora && f.local.trim()), Number(f.preco) >= 0 && Number(f.quantidade) > 0, seats > 0 && seats <= Number(f.quantidade)];
  const save = async () => {
    setBusy(true);
    try {
      const start = new Date(`${f.data}T${f.hora}`);
      const end = new Date(start.getTime() + (Number(f.duracao) || 3) * 3600000);
      const salesEnd = f.fimVendas ? new Date(`${f.fimVendas}T23:59`) : start;
      const event = await api.createEvent({ titulo: f.titulo, descricao: f.descricao, categoria: f.categoria, banner_url: f.banner_url, local: [f.local, f.cidade].filter(Boolean).join(" · ") });
      const session = await api.createSession(event.id, { data_inicio: start.toISOString(), data_fim: end.toISOString() });
      const lot = await api.createLot(session.id, { nome: f.lote, preco_base: Number(f.preco), capacidade_total: Number(f.quantidade), fim_vendas: salesEnd.toISOString() });
      await api.createSeatMap(lot.id, { setor: f.setor, linhas: Array.from({ length: rows }, (_, i) => String.fromCharCode(65 + i)), assentosPorLinha: Number(f.porFileira) });
      if (f.publicar) await api.setEventStatus(event.id, "PUBLICADO");
      toast({ title: "Evento salvo", text: f.publicar ? "O evento já aparece no catálogo." : "O evento ficou como rascunho.", tone: "success" });
      go("organizer-events");
    } catch (err) {
      toast({ title: "Não foi possível salvar", text: (err as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return <DashboardShell role={user?.role === "ADMIN" ? "admin" : "organizer"} page="create-event"><div className="breadcrumbs"><button onClick={() => go("organizer-events")}>Eventos</button><Icon name="chevron" size={14}/><span>Criar evento</span></div><PageTitle title="Criar novo evento" subtitle="Preencha as informações para publicar sua experiência."/><div className="stepper">{labels.map((l,i) => <button className={step === i+1 ? "active" : step > i+1 ? "done" : ""} onClick={() => i + 1 < step && setStep(i+1)} key={l}><span>{step > i+1 ? <Icon name="check"/> : i+1}</span><strong>{l}</strong></button>)}</div><section className="panel create-form">
    {step === 1 && <><h2>Informações básicas</h2><p>Conte ao público o que torna seu evento especial.</p><div className="form-grid"><div className="wide"><Field label="Nome do evento" placeholder="Ex.: Festival Horizonte 2027" value={f.titulo} onChange={set("titulo")} required/></div><label className="wide field"><span>Descrição</span><textarea placeholder="Descreva a experiência, atrações e informações importantes..." value={f.descricao} onChange={e => set("descricao")(e.target.value)}/></label><Select label="Categoria" value={f.categoria} onChange={set("categoria")}><option value="">Selecione uma categoria</option>{["Música", "Esporte", "Tecnologia", "Cultura", "Negócios"].map(c => <option key={c}>{c}</option>)}</Select><Field label="URL da imagem de capa" placeholder="https://..." value={f.banner_url} onChange={set("banner_url")}/></div></>}
    {step === 2 && <><h2>Data e local</h2><p>Defina quando e onde seu evento acontecerá.</p><div className="form-grid"><Field label="Data" type="date" value={f.data} onChange={set("data")} required/><Field label="Horário de início" type="time" value={f.hora} onChange={set("hora")} required/><Field label="Duração (horas)" type="number" value={f.duracao} onChange={set("duracao")}/><div className="wide"><Field label="Local" placeholder="Nome do espaço" value={f.local} onChange={set("local")} required/></div><Field label="Cidade / UF" placeholder="Porto Alegre, RS" value={f.cidade} onChange={set("cidade")}/></div></>}
    {step === 3 && <><div className="panel-head"><div><h2>Ingressos e lote</h2><p>Preço, quantidade e prazo de venda do primeiro lote.</p></div></div><div className="lot-card"><div className="lot-title"><strong>{f.lote || "Lote"}</strong><Badge tone="info">Em edição</Badge></div><div className="form-grid"><Field label="Nome" value={f.lote} onChange={set("lote")}/><Field label="Quantidade" type="number" value={f.quantidade} onChange={set("quantidade")}/><Field label="Preço (R$)" type="number" value={f.preco} onChange={set("preco")}/><Field label="Fim das vendas" type="date" value={f.fimVendas} onChange={set("fimVendas")}/></div></div></>}
    {step === 4 && <><h2>Mapa de assentos</h2><p>Assentos numerados por fileira, todos com o preço do lote.</p><div className="form-grid"><Field label="Setor" value={f.setor} onChange={set("setor")}/><Field label="Fileiras (A, B, C...)" type="number" value={f.fileiras} onChange={set("fileiras")}/><Field label="Assentos por fileira" type="number" value={f.porFileira} onChange={set("porFileira")}/></div><div className="seat-config-preview"><div><strong>{num(seats)} assentos</strong><p>{rows} fileiras · {f.porFileira} assentos por fileira · capacidade do lote {f.quantidade}</p></div>{seats > Number(f.quantidade) && <Badge tone="danger">Excede a capacidade</Badge>}</div><label className="check-field"><input type="checkbox" checked={f.publicar} onChange={e => setF({ ...f, publicar: e.target.checked })}/>Publicar no catálogo ao salvar</label></>}
    <div className="form-actions"><Button variant="ghost" onClick={() => step === 1 ? go("organizer-events") : setStep(step-1)}>{step === 1 ? "Cancelar" : "Voltar"}</Button><Button disabled={!valid[step - 1] || busy} onClick={() => step < 4 ? setStep(step+1) : save()}>{busy ? "Salvando..." : step < 4 ? "Continuar" : "Salvar evento"} <Icon name="arrow"/></Button></div>
  </section></DashboardShell>;
}

function ManageSeats() {
  const { go, params, user, toast } = useApp();
  const eventState = useAsync(() => api.event(params.eventId), [params.eventId]);
  const sessionId = eventState.data?.sessoes?.[0]?.id;
  const seatsState = useAsync(() => (sessionId ? api.seats(sessionId) : Promise.resolve([])), [sessionId]);
  const [seats, setSeats] = useState<any[]>([]);
  useEffect(() => { if (seatsState.data) setSeats(seatsState.data); }, [seatsState.data]);
  useRealtime(m => setSeats(current => applySeatUpdate(current, m)));

  const toggle = async (seat: any) => {
    if (seat.status !== "AVAILABLE" && seat.status !== "BLOCKED") { toast({ title: "Assento em uso", text: "Só é possível bloquear assento disponível." }); return; }
    try {
      const updated = await api.setSeatBlocked(seat.id, seat.status === "AVAILABLE");
      setSeats(current => current.map(s => s.id === seat.id ? { ...s, status: updated.status } : s));
    } catch (err) { toast({ title: "Falha ao alterar o assento", text: (err as Error).message }); }
  };
  const count = (status: string) => seats.filter(s => s.status === status).length;
  return <DashboardShell role={user?.role === "ADMIN" ? "admin" : "organizer"} page="organizer-events"><div className="breadcrumbs"><button onClick={() => go("organizer-events")}>Eventos</button><Icon name="chevron" size={14}/><span>Gerenciar assentos</span></div><PageTitle title="Mapa de assentos" subtitle={eventState.data?.titulo}/>
    <div className="metrics-grid compact-metrics"><Metric icon="users" label="Capacidade" value={num(seats.length)}/><Metric icon="check" label="Disponíveis" value={num(count("AVAILABLE"))}/><Metric icon="clock" label="Reservados" value={num(count("HELD"))}/><Metric icon="ticket" label="Vendidos" value={num(count("SOLD"))}/></div>
    <section className="panel admin-map"><div className="map-toolbar"><div><strong>Bloqueio de assentos</strong><span>Clique em um assento disponível para bloquear, ou em um bloqueado para liberar.</span></div></div><Async state={seatsState}>{() => <SeatMap seats={seats} admin onSelect={toggle}/>}</Async></section></DashboardShell>;
}

function Sales() {
  const { params, user } = useApp();
  const state = useAsync(() => api.eventSales(params.eventId), [params.eventId]);
  useRealtime(m => { if (m.type === "ACTIVITY" && /payment\.|order\./.test(m.payload.eventType)) state.reload(); });
  return <DashboardShell role={user?.role === "ADMIN" ? "admin" : "organizer"} page="organizer-events"><Async state={state}>{(s: any) => {
    const by = (status: string) => s.assentosPorStatus.find((x: any) => x.status === status) || { total: 0, valor: 0 };
    const total = s.assentosPorStatus.reduce((acc: number, x: any) => acc + Number(x.total), 0);
    return <>
      <PageTitle eyebrow={s.evento.titulo.toUpperCase()} title="Vendas do evento" subtitle="Atualizado em tempo real a cada pagamento."/>
      <div className="metrics-grid"><Metric icon="chart" label="Receita" value={brl(by("SOLD").valor)}/><Metric icon="ticket" label="Ingressos vendidos" value={num(by("SOLD").total)}/><Metric icon="clock" label="Reservas ativas" value={num(by("HELD").total)}/><Metric icon="users" label="Taxa de ocupação" value={`${total ? Math.round((Number(by("SOLD").total) / total) * 100) : 0}%`}/></div>
      <section className="panel chart-panel"><div className="panel-head"><div><h2>Ingressos emitidos por dia</h2><p>Últimos 30 dias</p></div></div><SimpleChart {...dailySeries(s.vendasPorDia, "ingressos")} title="Ingressos emitidos por dia"/></section>
      <section className="panel recent"><h2>Pedidos recentes</h2>{s.pedidosRecentes.length === 0 ? <Empty title="Sem pedidos" text="Os pedidos aparecem aqui assim que forem criados."/> : <div className="data-table"><div className="table-row head"><span>Pedido</span><span>Cliente</span><span>Assentos</span><span>Valor</span><span>Status</span><span>Data</span></div>{s.pedidosRecentes.map((o: any) => <div className="table-row" key={o.id}><strong>{shortId(o.id)}</strong><span>{o.cliente}</span><span>{o.assentos}</span><strong>{brl(o.valor_total)}</strong><StatusBadge map={ORDER_STATUS} status={o.status}/><span>{dateTime(o.criado_em)}</span></div>)}</div>}</section>
    </>;
  }}</Async></DashboardShell>;
}

const ACTIVITY_LABEL: Record<string, [string, IconName]> = {
  "reservation.created": ["Reserva criada", "clock"], "reservation.released": ["Reserva liberada", "x"], "reservation.expired": ["Reserva expirada", "x"],
  "order.created": ["Pedido criado", "orders"], "order.cancelled": ["Pedido cancelado", "x"], "order.expired": ["Pedido expirado", "x"],
  "payment.requested": ["Pagamento iniciado", "card"], "payment.approved": ["Pagamento aprovado", "check"], "payment.declined": ["Pagamento recusado", "x"], "payment.refunded": ["Pagamento estornado", "card"],
  "ticket.issued": ["Ingresso emitido", "ticket"], "ticket.checked_in": ["Check-in na portaria", "check"],
};

function ActivityFeed() {
  const [items, setItems] = useState<RealtimeMessage[]>([]);
  useRealtime(m => { if (m.type === "ACTIVITY") setItems(list => [m, ...list].slice(0, 12)); });
  return <div className="activity-list">{items.length === 0 && <p className="demo-hint">Aguardando eventos. Cada reserva, pagamento ou check-in aparece aqui na hora.</p>}{items.map(m => { const key = String(m.payload.eventType).replace("com.pulsepass.", ""); const [label, icon] = ACTIVITY_LABEL[key] || [key, "grid"]; const d = m.payload.data || {}; return <div className="activity" key={m.payload.eventId}><span><Icon name={icon}/></span><div><strong>{label}</strong><p>{[d.order_id && `Pedido ${shortId(d.order_id)}`, d.setor && `${d.setor} ${d.linha}${d.numero}`, d.valor && brl(d.valor), d.reason].filter(Boolean).join(" · ")}</p></div><small>{time(m.timestamp)}</small></div>; })}</div>;
}

function CheckinPanel() {
  const [code, setCode] = useState("");
  const [device, setDevice] = useState("PORTAO_A_01");
  const [result, setResult] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setBusy(true);
    try { setResult(await api.checkin(code.trim(), device)); }
    catch (err) { setResult({ sucesso: false, mensagem: (err as Error).message }); }
    finally { setBusy(false); setCode(""); }
  };
  return <section className="panel"><h2>Validação de portaria</h2><p className="demo-hint">Cole o conteúdo do QR Code lido pela câmera ou digite o código de resgate de 8 caracteres.</p><form onSubmit={submit} className="form-grid"><div className="wide"><Field label="QR Code ou código de resgate" value={code} onChange={setCode} placeholder="Ex.: 3F9A1C0B"/></div><Field label="Dispositivo" value={device} onChange={setDevice}/><Button type="submit" disabled={busy || !code.trim()}>{busy ? "Validando..." : "Validar entrada"}</Button></form>
    {result && <div className={`checkin-result ${result.sucesso ? "ok" : "fail"}`} role="status"><strong>{result.mensagem}</strong>{typeof result.tempoProcessamentoMs === "number" && <span> · validado em {result.tempoProcessamentoMs} ms</span>}</div>}</section>;
}

const SERVICES = [["iam", "Identidade (IAM)"], ["catalog", "Catálogo e inventário"], ["orders", "Pedidos e pagamentos"], ["ticketing", "Emissão de ingressos"], ["analytics", "Telemetria"], ["realtime", "Tempo real"]];

function ServiceHealth() {
  const state = useAsync(() => Promise.all(SERVICES.map(([id]) => api.serviceHealth(id))), []);
  useEffect(() => { const id = setInterval(state.reload, 15000); return () => clearInterval(id); }, [state.reload]);
  return <section className="panel status-panel"><h2>Saúde dos serviços</h2>{SERVICES.map(([id, label], i) => { const up = state.data?.[i]; return <div key={id}><span><i className={up === false ? "off" : ""}/> {label}</span><Badge tone={up === undefined ? "neutral" : up ? "success" : "danger"}>{up === undefined ? "Verificando" : up ? "Operacional" : "Indisponível"}</Badge></div>; })}</section>;
}

function useDashboard() {
  const state = useAsync(() => api.dashboard(), []);
  const last = useRef(0);
  useRealtime(m => { if (m.type === "ACTIVITY" && Date.now() - last.current > 3000) { last.current = Date.now(); state.reload(); } });
  return state;
}

const statusTotal = (rows: any[], status: string, key = "status") => Number(rows.find(r => r[key] === status)?.total || 0);

function Operator() {
  const state = useDashboard();
  return <DashboardShell role="operator" page="operator"><PageTitle eyebrow="CENTRAL OPERACIONAL" title="Visão em tempo real" subtitle="Fluxo de pedidos, reservas, emissões e portaria."/>
    <Async state={state}>{(d: any) => { const funnel = (m: string) => d.funnel.find((f: any) => f.metric === m)?.total || 0; return <div className="metrics-grid"><Metric icon="orders" label="Pedidos pagos" value={num(statusTotal(d.snapshot.ordersByStatus, "PAGO"))}/><Metric icon="clock" label="Pagamentos aguardando" value={num(d.snapshot.pagamentosPendentes)} tone="warning"/><Metric icon="ticket" label="Reservas ativas" value={num(statusTotal(d.snapshot.seatsByStatus, "HELD"))}/><Metric icon="check" label="Check-ins" value={num(funnel("ticket.checked_in"))} delta={`${num(funnel("ticket.issued"))} ingressos emitidos`}/></div>; }}</Async>
    <div className="dashboard-grid"><CheckinPanel/><ServiceHealth/></div>
    <section className="panel"><div className="panel-head"><div><h2>Atividades recentes</h2><p>Eventos de domínio recebidos pelo Kafka.</p></div></div><ActivityFeed/></section>
  </DashboardShell>;
}

function Admin() {
  const state = useDashboard();
  const events = useAsync(() => api.organizerEvents(), []);
  return <DashboardShell role="admin" page="admin"><PageTitle eyebrow="ADMINISTRAÇÃO" title="Dashboard da plataforma" subtitle="Indicadores agregados a partir dos tópicos do Kafka."/><Async state={state}>{(d: any) => {
    const users = d.snapshot.usersByRole;
    const totalUsers = users.reduce((acc: number, u: any) => acc + Number(u.total), 0);
    const orders = d.snapshot.ordersByStatus.reduce((acc: number, o: any) => acc + Number(o.total), 0);
    const revenue = dailySeries(d.series.filter((s: any) => s.metrica === "receita"));
    return <>
      <div className="metrics-grid"><Metric icon="users" label="Usuários cadastrados" value={num(totalUsers)}/><Metric icon="user" label="Organizadores" value={num(statusTotal(users, "ORGANIZER", "role"))}/><Metric icon="calendar" label="Eventos publicados" value={num(d.snapshot.eventosAtivos)}/><Metric icon="orders" label="Pedidos" value={num(orders)} delta={`Receita ${brl(d.receitaTotal)}`}/></div>
      <div className="dashboard-grid"><section className="panel chart-panel"><h2>Receita por dia</h2><SimpleChart {...revenue} title="Receita diária dos últimos 30 dias"/></section><section className="panel status-panel"><h2>Funil de conversão</h2>{d.funnel.map((f: any) => <div key={f.metric}><span>{f.label}</span><strong>{num(f.total)}</strong></div>)}</section></div>
    </>;
  }}</Async>{events.data && <RecentEvents events={events.data}/>}<section className="panel"><div className="panel-head"><div><h2>Atividades recentes</h2><p>Tempo real.</p></div></div><ActivityFeed/></section></DashboardShell>;
}

function AdminUsers() {
  const { toast } = useApp();
  const state = useAsync(() => api.users(), []);
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ nome: "", email: "", senha: "", role: "ORGANIZER" });
  const [busy, setBusy] = useState(false);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await api.createUser(form); setCreating(false); setForm({ nome: "", email: "", senha: "", role: "ORGANIZER" }); state.reload(); toast({ title: "Usuário criado", text: `${form.email} já pode entrar.`, tone: "success" }); }
    catch (err) { toast({ title: "Não foi possível criar", text: (err as Error).message }); }
    finally { setBusy(false); }
  };
  const toggle = async (u: any) => {
    try { await api.setUserStatus(u.id, !u.ativo); state.reload(); }
    catch (err) { toast({ title: "Falha ao alterar status", text: (err as Error).message }); }
  };
  const list = (state.data || []).filter(u => (!role || u.role === role) && `${u.nome} ${u.email}`.toLowerCase().includes(query.toLowerCase()));
  return <DashboardShell role="admin" page="admin-users"><PageTitle eyebrow="CONTROLE DE ACESSO" title="Usuários" subtitle="Cadastre organizadores e operadores e controle o acesso." action={<Button icon="plus" onClick={() => setCreating(true)}>Adicionar usuário</Button>}/><div className="table-tools"><Search placeholder="Buscar por nome ou e-mail..." value={query} onChange={setQuery}/><Select value={role} onChange={setRole}><option value="">Todos os papéis</option>{Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></div>
    <section className="panel"><Async state={state}>{() => <div className="data-table users-table"><div className="table-row head"><span>Nome</span><span>E-mail</span><span>Papel</span><span>Status</span><span>Ações</span></div>{list.map(u => <div className="table-row" key={u.id}><span className="user-cell"><span className="avatar">{initials(u.nome)}</span><strong>{u.nome}</strong></span><span>{u.email}</span><Badge tone="info">{ROLE_LABEL[u.role]}</Badge><Badge tone={u.ativo ? "success" : "danger"}>{u.ativo ? "Ativo" : "Desativado"}</Badge><Button variant="ghost" onClick={() => toggle(u)}>{u.ativo ? "Desativar" : "Reativar"}</Button></div>)}</div>}</Async></section>
    {creating && <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Adicionar usuário"><form className="modal modal-form" onSubmit={create}><button type="button" className="modal-close" onClick={() => setCreating(false)} aria-label="Fechar"><Icon name="x"/></button><h2>Adicionar usuário</h2><p>A conta é criada no Keycloak com o papel escolhido.</p><Field label="Nome" value={form.nome} onChange={v => setForm({ ...form, nome: v })} required/><Field label="E-mail" type="email" value={form.email} onChange={v => setForm({ ...form, email: v })} required/><Field label="Senha inicial" type="password" value={form.senha} onChange={v => setForm({ ...form, senha: v })} required/><Select label="Papel" value={form.role} onChange={v => setForm({ ...form, role: v })}><option value="ORGANIZER">Organizador</option><option value="OPERATOR">Operador</option><option value="ADMIN">Admin</option></Select><Button className="full" type="submit" disabled={busy}>{busy ? "Criando..." : "Criar usuário"}</Button></form></div>}
  </DashboardShell>;
}

const AUDIT_LABEL: Record<string, string> = { LOGIN_SUCESSO: "Login", LOGIN_FALHA: "Falha de login", LOGOUT: "Logout", CADASTRO_CLIENTE: "Cadastro de cliente", USUARIO_CRIADO: "Usuário criado", USUARIO_ATIVADO: "Usuário reativado", USUARIO_DESATIVADO: "Usuário desativado" };

function Audit() {
  const state = useAsync(() => api.audit(), []);
  const [query, setQuery] = useState("");
  const list = (state.data || []).filter(l => `${l.email} ${l.acao} ${l.recurso || ""}`.toLowerCase().includes(query.toLowerCase()));
  return <DashboardShell role="admin" page="audit"><PageTitle eyebrow="SEGURANÇA" title="Auditoria" subtitle="Credenciais e gestão cadastral (últimos 200 registros)."/><div className="table-tools"><Search placeholder="Buscar ação, e-mail ou recurso..." value={query} onChange={setQuery}/></div><section className="panel"><Async state={state}>{() => list.length === 0 ? <Empty title="Nenhum registro" text="Logins e alterações de cadastro aparecem aqui."/> : <div className="data-table audit-table"><div className="table-row head"><span>Data/hora</span><span>Usuário</span><span>Ação</span><span>Recurso</span></div>{list.map(l => <div className="table-row" key={l.id}><span>{dateTime(l.criado_em)}</span><strong>{l.nome || l.email}</strong><span>{AUDIT_LABEL[l.acao] || l.acao} {!l.sucesso && <Badge tone="danger">Falhou</Badge>}</span><code>{l.recurso || l.ip || "-"}</code></div>)}</div>}</Async></section></DashboardShell>;
}

/* ---------- Páginas de referência (mapa de navegação e estados) ---------- */

function NavigationMap() {
  const { go } = useApp();
  const FlowBox = ({ children, page }: { children: React.ReactNode; page?: Page }) => <button className="flow-box" onClick={() => page && go(page)}>{children}</button>;
  return <main className="nav-map-page"><div className="nav-map-header"><div><Logo onClick={() => go("events")}/><Badge tone="purple">Protótipo navegável</Badge></div><PageTitle title="Navigation Map" subtitle="Mapa visual dos principais fluxos e papéis da plataforma PulsePass." action={<Button variant="outline" onClick={() => go("events")}>Voltar à aplicação</Button>}/></div>
    <section className="flow-section customer-flow"><div className="flow-title"><span>01</span><div><h2>Fluxo Cliente</h2><p>Descoberta, compra e acesso ao ingresso.</p></div></div><div className="flow-chain"><FlowBox page="login">Login / Cadastro</FlowBox><i>→</i><FlowBox page="events">Catálogo de eventos</FlowBox><i>→</i><FlowBox page="event">Detalhes do evento</FlowBox><i>→</i><FlowBox page="seats">Seleção de assentos</FlowBox><i>→</i><FlowBox page="reservation">Reserva · 10 min</FlowBox><i>→</i><FlowBox page="checkout">Checkout</FlowBox><i>→</i><FlowBox page="processing">Pagamento</FlowBox><i>→</i><FlowBox page="success">Confirmação</FlowBox><i>→</i><FlowBox page="ticket">Ingresso</FlowBox></div><div className="secondary-flows"><div><FlowBox page="events">Catálogo</FlowBox><i>→</i><FlowBox page="orders">Meus pedidos</FlowBox><i>→</i><FlowBox page="order">Detalhes do pedido</FlowBox></div><div><FlowBox page="events">Catálogo</FlowBox><i>→</i><FlowBox page="tickets">Meus ingressos</FlowBox><i>→</i><FlowBox page="ticket">Ingresso</FlowBox></div><div><FlowBox>Perfil</FlowBox><i>→</i><FlowBox page="login">Logout</FlowBox></div></div></section>
    <div className="role-flows"><section className="flow-section"><div className="flow-title"><span>02</span><div><h2>Fluxo Organizador</h2><p>Criação e gestão de eventos.</p></div></div><div className="vertical-flow"><FlowBox page="login">Login</FlowBox><i>↓</i><FlowBox page="organizer">Dashboard</FlowBox><i>↓</i><FlowBox page="organizer-events">Meus eventos</FlowBox><div className="flow-branches"><FlowBox page="create-event">Criar / Editar</FlowBox><FlowBox page="manage-seats">Gerenciar assentos</FlowBox><FlowBox page="sales">Visualizar vendas</FlowBox></div></div></section>
      <section className="flow-section"><div className="flow-title"><span>03</span><div><h2>Fluxo Operador</h2><p>Monitoramento operacional.</p></div></div><div className="vertical-flow"><FlowBox page="login">Login</FlowBox><i>↓</i><FlowBox page="operator">Dashboard operacional</FlowBox><div className="flow-branches"><FlowBox>Eventos</FlowBox><FlowBox>Pedidos</FlowBox><FlowBox>Ingressos</FlowBox></div></div></section>
      <section className="flow-section"><div className="flow-title"><span>04</span><div><h2>Fluxo Admin</h2><p>Governança da plataforma.</p></div></div><div className="vertical-flow"><FlowBox page="login">Login</FlowBox><i>↓</i><FlowBox page="admin">Admin Dashboard</FlowBox><div className="flow-branches"><FlowBox page="admin-users">Usuários</FlowBox><FlowBox>Organizadores</FlowBox><FlowBox>Eventos</FlowBox><FlowBox page="audit">Auditoria</FlowBox></div></div></section></div>
    <div className="map-legend"><span><i/> Clique nas caixas para navegar</span><span>Setas indicam a progressão principal do fluxo</span></div>
  </main>;
}

function StatesPage() {
  const { go } = useApp();
  return <main className="content-section states-page">
    <div className="breadcrumbs"><button onClick={() => go("events")}>PulsePass</button><Icon name="chevron" size={14}/><span>Estados do sistema</span></div>
    <PageTitle eyebrow="07 — STATES AND ERRORS" title="Estados e casos de erro" subtitle="Referência visual para comportamentos críticos da plataforma."/>
    <section className="state-group"><h2>Estados de domínio</h2><div className="state-reference-grid">
      <div className="reference-card"><strong>Pedido</strong><div><Badge tone="neutral">Criado</Badge><Badge tone="info">Reservado</Badge><Badge tone="warning">Aguardando pagamento</Badge><Badge tone="success">Pago</Badge><Badge tone="danger">Expirado</Badge></div></div>
      <div className="reference-card"><strong>Evento</strong><div><Badge tone="neutral">Rascunho</Badge><Badge tone="success">Publicado</Badge><Badge tone="danger">Encerrado</Badge></div></div>
      <div className="reference-card"><strong>Pagamento</strong><div><Badge tone="warning">Aguardando</Badge><Badge tone="info">Processando</Badge><Badge tone="success">Confirmado</Badge><Badge tone="danger">Falhou</Badge></div></div>
      <div className="reference-card"><strong>Assento</strong><div className="inline-seat-states"><span><i className="available"/>Disponível</span><span><i className="selected"/>Selecionado</span><span><i className="reserved"/>Reservado</span><span><i className="sold"/>Vendido</span></div></div>
    </div></section>
    <section className="state-group"><h2>Feedback e exceções</h2><div className="error-showcase">
      <div className="error-card"><span className="error-card-icon"><Icon name="ticket"/></span><Badge tone="danger">Conflito de reserva</Badge><h3>O assento selecionado acabou de ser reservado por outra pessoa.</h3><p>Atualizamos o mapa para mostrar a disponibilidade mais recente.</p><Button variant="outline" onClick={() => go("seats")}>Escolher outro assento</Button></div>
      <div className="error-card"><span className="error-card-icon"><Icon name="card"/></span><Badge tone="danger">Pagamento falhou</Badge><h3>Não foi possível processar o pagamento.</h3><p>Verifique os dados informados ou escolha outra forma de pagamento.</p><Button variant="outline" onClick={() => go("checkout")}>Tentar novamente</Button></div>
      <div className="error-card"><span className="error-card-icon"><Icon name="clock"/></span><Badge tone="warning">Tempo esgotado</Badge><h3>Sua reserva expirou.</h3><p>O assento foi liberado e pode ser selecionado por outra pessoa.</p><Button variant="outline" onClick={() => go("seats")}>Voltar aos assentos</Button></div>
      <div className="error-card empty-card"><span className="empty-illustration"><Icon name="search" size={28}/></span><Badge tone="neutral">Estado vazio</Badge><h3>Não encontramos eventos.</h3><p>Tente remover alguns filtros ou buscar por outro termo.</p><Button variant="outline" onClick={() => go("events")}>Limpar filtros</Button></div>
      <div className="error-card loading-card"><span className="spinner"/><Badge tone="info">Carregando</Badge><h3>Buscando os melhores eventos...</h3><p>Aguarde enquanto atualizamos o catálogo.</p><div className="skeleton-lines"><i/><i/><i/></div></div>
    </div></section>
  </main>;
}

/* ---------- Raiz: navegação por hash, sessão, controle de acesso e tempo real ---------- */

const NOTICE_FROM_MESSAGE: Record<string, (p: any) => Omit<Notice, "id" | "at"> | null> = {
  PAYMENT_UPDATED: p => p.status === "APROVADO"
    ? { title: "Pagamento confirmado", text: `Seu pedido ${shortId(p.orderId)} foi aprovado.`, icon: "check", tone: 0 }
    : { title: p.status === "ESTORNADO" ? "Pagamento estornado" : "Pagamento recusado", text: `Pedido ${shortId(p.orderId)}.`, icon: "x", tone: 2 },
  TICKET_ISSUED: p => ({ title: "Ingresso emitido", text: `Pedido ${shortId(p.orderId)}: ingresso disponível e enviado por e-mail.`, icon: "ticket", tone: 1 }),
  RESERVATION_EXPIRED: () => ({ title: "Reserva expirada", text: "O prazo de 10 minutos terminou e o assento foi liberado.", icon: "clock", tone: 2 }),
  ORDER_UPDATED: p => (p.status === "EXPIRADO" ? { title: "Pedido expirado", text: `Pedido ${shortId(p.orderId)} expirou sem pagamento.`, icon: "clock", tone: 2 } : null),
};

export default function App() {
  const [nav, setNav] = useState(readHash);
  const [user, setUser] = useState<AuthUser | null>(auth.user);
  const [ready, setReady] = useState(false);
  const [flow, setFlowState] = useState<Flow>(readFlow);
  const [toastData, setToastData] = useState<ToastData | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const onHash = () => setNav(readHash());
    window.addEventListener("hashchange", onHash);
    const offAuth = auth.onChange(setUser);
    const offStatus = realtime.onStatus(setLive);
    auth.restore().finally(() => setReady(true));
    return () => { window.removeEventListener("hashchange", onHash); offAuth(); offStatus(); };
  }, []);

  // Reabre o WebSocket com a identidade atual quando a pessoa entra ou sai.
  useEffect(() => { if (ready) realtime.connect(auth.token); }, [ready, user?.id]);

  useRealtime(m => {
    const make = NOTICE_FROM_MESSAGE[m.type];
    const notice = make?.(m.payload);
    if (notice) setNotices(list => [{ ...notice, id: `${m.type}-${m.timestamp}-${Math.random()}`, at: m.timestamp }, ...list].slice(0, 20));
  });

  useEffect(() => {
    if (!toastData) return;
    const id = setTimeout(() => setToastData(null), 4500);
    return () => clearTimeout(id);
  }, [toastData]);

  const go = useCallback((page: Page, params: Params = {}) => {
    const query = new URLSearchParams(params).toString();
    location.hash = `/${page}${query ? `?${query}` : ""}`;
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  const setFlow = useCallback((f: Flow) => {
    setFlowState(f);
    try { sessionStorage.setItem("pulsepass.flow", JSON.stringify(f)); } catch { /* sem sessionStorage o fluxo vale só nesta aba */ }
  }, []);

  const logout = useCallback(async () => {
    await auth.logout().catch(() => undefined);
    setFlow({});
    setNotices([]);
    go("events");
  }, [go, setFlow]);

  const state: AppState = {
    page: nav.page, params: nav.params, user, go, flow, setFlow, logout, live, notices,
    toast: setToastData,
    markRead: () => setNotices(list => list.map(n => ({ ...n, read: true }))),
  };

  const rule = ACCESS[nav.page];
  const blocked = ready && rule && (!user || (rule !== "auth" && !rule.includes(user.role)));
  useEffect(() => {
    if (blocked && !user) go("login", { next: nav.page, ...nav.params });
  }, [blocked, user, nav, go]);

  const render = () => {
    if (!ready) return <Loading text="Abrindo o PulsePass..."/>;
    if (blocked) return user ? <PublicLayout><main className="content-section"><Empty title="Acesso restrito" text="Sua conta não tem permissão para esta área." action={<Button onClick={() => go(ROLE_HOME[user.role])}>Ir para minha área</Button>}/></main></PublicLayout> : <Loading/>;
    switch (nav.page) {
      case "login": return <AuthPage/>;
      case "signup": return <AuthPage signup/>;
      case "organizer": return <OrganizerDashboard/>;
      case "organizer-events": return <OrganizerEvents/>;
      case "create-event": return <CreateEvent/>;
      case "manage-seats": return <ManageSeats/>;
      case "sales": return <Sales/>;
      case "operator": return <Operator/>;
      case "admin": return <Admin/>;
      case "admin-users": return <AdminUsers/>;
      case "audit": return <Audit/>;
      case "navigation": return <NavigationMap/>;
      case "processing": return <Processing/>;
      default: break;
    }
    const content: Partial<Record<Page, React.ReactNode>> = {
      events: <EventsPage/>, event: <EventDetails/>, seats: <SeatsPage/>, reservation: <Reservation/>, checkout: <Checkout/>,
      success: <Success/>, ticket: <TicketPage/>, tickets: <Tickets/>, orders: <Orders/>, order: <OrderDetail/>, states: <StatesPage/>,
    };
    return <PublicLayout>{content[nav.page] || <EventsPage/>}</PublicLayout>;
  };

  return <AppContext.Provider value={state}>
    {render()}
    {toastData && <div className={`toast ${toastData.tone === "success" ? "success" : ""}`} role="status" aria-live="polite"><span><Icon name={toastData.tone === "success" ? "check" : "x"}/></span><div><strong>{toastData.title}</strong><p>{toastData.text}</p></div><button onClick={() => setToastData(null)} aria-label="Fechar aviso"><Icon name="x"/></button></div>}
  </AppContext.Provider>;
}
