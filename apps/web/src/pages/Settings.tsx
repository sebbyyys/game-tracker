import { useRouter, useRouterState } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { ActivitySection, AboutSection } from "../components/settings/ActivityAbout.tsx";
import { SourcesSection } from "../components/settings/SourcesSection.tsx";
import { AppearanceSection } from "../components/settings/AppearanceSection.tsx";
import { AchievementsSection } from "../components/settings/AchievementsSection.tsx";
import { ArtSection } from "../components/settings/ArtSection.tsx";
import { NotificationsSection } from "../components/settings/NotificationsSection.tsx";
import { ProfileSection } from "../components/settings/ProfileSection.tsx";
import { PlatformIconsSection } from "../components/platforms/PlatformsSection.tsx";
import { PricesSection } from "../components/settings/PricesSection.tsx";
import { SteamSection } from "../components/settings/SteamSection.tsx";
import { TimeSourcesSection } from "../components/settings/TimeSourcesSection.tsx";
import { TagsSection } from "../components/settings/TagsSection.tsx";
import { PeopleSection } from "../components/settings/PeopleSection.tsx";
import { DuplicatesSection } from "../components/merge/DuplicatesSection.tsx";
import { BackupSection, DataCheckSection, ImportSection, StartFreshSection } from "../components/settings/DataSections.tsx";
import { SettingsForm } from "../components/settings/common.tsx";
import { BandsSection, GoalsSection, PickScoreSection, PlatformsSection, WhatNextSection } from "../components/settings/TuningSections.tsx";
import { SettingsNav, newTabClick } from "../components/settings/nav.ts";
import { reveal } from "../components/settings/reveal.ts";
import { searchSettings, type Hit } from "../components/settings/searchIndex.ts";
import { useTopicStatus } from "../components/settings/status.ts";
import { TOPICS, resolveHash, type SectionId, type TopicId } from "../components/settings/topics.ts";
import { ErrorState, Icon, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { useAuthStatus, useSettings } from "../lib/queries.ts";
import type { Settings } from "../lib/types.ts";
import { useMedia } from "../lib/use-media.ts";
import "../styles/settings.css";

const VIEW: Record<SectionId, (s: Settings) => ReactNode> = {
  appearance: () => <AppearanceSection />,
  goals: (s) => <GoalsSection s={s} />,
  pick: (s) => <PickScoreSection s={s} />,
  "what-next": (s) => <WhatNextSection s={s} />,
  bands: (s) => <BandsSection s={s} />,
  achievements: () => <AchievementsSection />,
  platforms: (s) => <PlatformsSection s={s} />,
  "platform-icons": () => <PlatformIconsSection />,
  tags: () => <TagsSection />,
  people: () => <PeopleSection />,
  duplicates: () => <DuplicatesSection />,
  "data-check": () => <DataCheckSection />,
  steam: () => <SteamSection />,
  time: () => <TimeSourcesSection />,
  sources: () => <SourcesSection />,
  art: () => <ArtSection />,
  prices: (s) => <PricesSection s={s} />,
  notifications: (s) => <NotificationsSection s={s} />,
  backup: () => <BackupSection />,
  import: () => <ImportSection />,
  activity: () => <ActivitySection />,
  "start-fresh": () => <StartFreshSection />,
  profile: () => <ProfileSection />,
  api: () => <AboutSection />,
};

/** The spot someone asked for: see reveal(). `n` makes asking twice for the same one count twice. */
interface Want {
  section: SectionId | null;
  names: string[] | null;
  top: boolean;
  n: number;
}

const isFirst = (topic: TopicId, section: SectionId) => TOPICS.find((t) => t.id === topic)!.sections[0] === section;

/**
 * Eight topics, one at a time. Wide screens keep the list beside the topic; narrow ones show the list at /settings and
 * the topic at its address, so Back returns to the list. A topic stays mounted (hidden) once visited, which is what keeps
 * unsaved edits, shown and saved together by SettingsForm.
 */
function Topics({ s }: { s: Settings }) {
  const router = useRouter();
  const location = useRouterState({ select: (r) => r.location });
  const hash = location.hash;
  const narrow = useMedia("(max-width: 900px)");
  const current: TopicId | null = resolveHash(hash)?.topic ?? (narrow ? null : "looks");
  const [visited, setVisited] = useState<ReadonlySet<TopicId>>(new Set());
  if (current && !visited.has(current)) setVisited(new Set(visited).add(current));

  const [query, setQuery] = useState("");
  const password = useAuthStatus().data?.authMode === "password";
  const hits = searchSettings(query, { password });
  const status = useTopicStatus(s);

  const root = useRef<HTMLDivElement>(null);
  const [want, setWant] = useState<Want | null>(null);
  const asked = useRef(0);
  const show = (section: SectionId | null, names: string[] | null, topic: TopicId) =>
    setWant({ section, names, top: !names && (!section || isFirst(topic, section)), n: ++asked.current });
  useEffect(() => (want && root.current ? reveal({ ...want, watch: root.current }) : undefined), [want]);

  // A link from elsewhere (/settings#profile, a notification) goes to its section. Back and Forward don't: the router puts
  // the page where it was. `own` is an address go() has already dealt with.
  const own = useRef<string | null>(null);
  const seen = useRef(new Set<string>());
  const key = location.state.__TSR_key ?? "";
  useEffect(() => {
    // An address typed or followed without the router has no key, so it counts as new every time.
    if (key && seen.current.has(key)) return;
    seen.current.add(key);
    if (own.current === hash) {
      own.current = null;
      return;
    }
    const r = resolveHash(hash);
    // A link can also name a row of that section, in its history state (the Backlog age card does).
    const row = (location.state as { stRow?: string }).stRow;
    if (r?.section) show(r.section, row ? [row] : null, r.topic);
  }, [key, hash]);

  // A dialog left open in a topic that Back has just hidden would keep the page unclickable.
  useEffect(() => {
    root.current?.querySelectorAll<HTMLDialogElement>(".st-topic[hidden] dialog[open]").forEach((d) => d.close());
  }, [current]);

  /** To a topic or section. `names`: that row of it. `list`: chosen in the topic list, so just the top of the topic. */
  const go = (to: string, names: string[] | null = null, list = false) => {
    const r = resolveHash(to);
    if (!r) return;
    show(list ? null : r.section, names, r.topic);
    if (to === hash) return;
    own.current = to;
    const state = { stFromList: current === null } as Record<string, unknown>;
    void router.navigate({ to: "/settings", hash: to, search: true, state, resetScroll: false, hashScrollIntoView: false, viewTransition: false });
  };
  const toList = () => {
    if ((location.state as { stFromList?: boolean }).stFromList) router.history.back();
    else void router.navigate({ to: "/settings", search: true, replace: true, viewTransition: false });
  };
  const click = (run: () => void) => (e: MouseEvent) => {
    if (newTabClick(e)) return;
    e.preventDefault();
    run();
  };
  const open = (h: Hit) => go(h.section, [h.title, ...(h.also ?? []), ...(h.or ?? [])]);

  const item = (id: string, name: string, sub: string | undefined, run: () => void, on?: boolean, itemKey = id) => (
    <a key={itemKey} href={router.buildLocation({ to: "/settings", hash: id }).publicHref} aria-current={on ? "true" : undefined} onClick={click(run)}>
      <span className="st-nav-t">
        <span className="st-nav-n">{name}</span>
        {sub ? <small>{sub}</small> : null}
      </span>
      <Icon icon={ChevronRight} />
    </a>
  );

  return (
    <SettingsNav.Provider value={go}>
      <div className="st-layout" data-view={current ? "topic" : "list"} ref={root}>
        <div className="st-side">
          <input
            type="search"
            className="inp st-find"
            placeholder="Search settings"
            aria-label="Search settings"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && hits[0]) open(hits[0]);
            }}
          />
          <p className="sr-only" role="status">{query.trim() ? `${hits.length} ${hits.length === 1 ? "result" : "results"}` : ""}</p>
          {!query.trim() ? (
            <nav className="st-nav" aria-label="Settings topics">
              {TOPICS.map((t) => item(t.id, t.name, status[t.id], () => go(t.id, null, true), t.id === current))}
            </nav>
          ) : hits.length ? (
            <nav className="st-nav" aria-label="Search results">
              {hits.map((h) => item(h.section, h.title, h.topic.name, () => open(h), false, `${h.section} ${h.title}`))}
            </nav>
          ) : (
            <p className="st-nohit">No setting matches that. Try another word, such as “colour” or “backup”.</p>
          )}
        </div>
        <div className="st-main">
          {TOPICS.filter((t) => visited.has(t.id)).map((t) => (
            <div key={t.id} className="st-topic" data-topic={t.id} hidden={t.id !== current}>
              <div className="st-topic-head">
                {narrow ? (
                  <button type="button" className="st-back" onClick={toList}>
                    <Icon icon={ChevronLeft} />
                    All settings
                  </button>
                ) : null}
                {/* Notifications is one panel of the same name: its own heading does. */}
                {t.id !== "notifications" ? (
                  <>
                    <h2>{t.name}</h2>
                    <p>{t.blurb}</p>
                  </>
                ) : null}
              </div>
              <div className="st-body">
                {t.sections.map((id) => (
                  <Fragment key={id}>{VIEW[id](s)}</Fragment>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </SettingsNav.Provider>
  );
}

export function SettingsPage() {
  const q = useSettings();
  const ready = !q.isLoading && !!q.data;
  return (
    <>
      <PageHead title="Settings" sub="Pick a topic, or search for an option." />
      {q.isError ? (
        <ErrorState error={q.error} retry={() => void q.refetch()} />
      ) : !ready ? (
        <div className="st-layout" aria-busy="true">
          <div className="st-nav-ph" />
          <div className="st-body">
            <Panel><Skeleton heights={[22, 14, 34, 34, 34]} gap={12} /></Panel>
            <Panel><Skeleton heights={[22, 14, 34, 34, 34]} gap={12} /></Panel>
          </div>
        </div>
      ) : (
        <SettingsForm>
          <Topics s={q.data!} />
        </SettingsForm>
      )}
    </>
  );
}
