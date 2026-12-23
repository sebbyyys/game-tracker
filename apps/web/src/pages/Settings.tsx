import { useEffect, useRef, useState } from "react";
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
import { DuplicatesSection } from "../components/merge/DuplicatesSection.tsx";
import { BackupSection, DataCheckSection, ImportSection, StartFreshSection } from "../components/settings/DataSections.tsx";
import { SettingsForm } from "../components/settings/common.tsx";
import { BandsSection, GoalsSection, PickScoreSection, PlatformsSection, WhatNextSection } from "../components/settings/TuningSections.tsx";
import { ErrorState, PageHead, Panel, Skeleton } from "../components/ui.tsx";
import { useSettings } from "../lib/queries.ts";
import "../styles/settings.css";

const NAV = [
  ["profile", "Profile"],
  ["appearance", "Appearance"],
  ["goals", "Goals and pace"],
  ["pick", "Pick score"],
  ["what-next", "What next"],
  ["bands", "Bands and eras"],
  ["platforms", "Platforms"],
  ["platform-icons", "Platform icons"],
  ["tags", "Tags"],
  ["achievements", "Achievements"],
  ["art", "Art and links"],
  ["sources", "Integrations"],
  ["prices", "Prices"],
  ["notifications", "Notifications"],
  ["backup", "Backup and restore"],
  ["import", "Import"],
  ["duplicates", "Duplicates"],
  ["steam", "Steam"],
  ["time", "Time sources"],
  ["activity", "Activity log"],
  ["api", "API and about"],
] as const;

/** Which section is under the top of the viewport: the last one whose top has crossed the line. */
function useScrollSpy(ids: readonly string[], ready: boolean) {
  const [cur, setCur] = useState<string>(ids[0]!);
  const lock = useRef(0);
  useEffect(() => {
    if (!ready) return;
    const els = ids.map((id) => document.getElementById(id)).filter((e): e is HTMLElement => e !== null);
    const visible = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) (e.isIntersecting ? visible.add(e.target.id) : visible.delete(e.target.id));
        if (performance.now() < lock.current) return;
        const first = ids.find((id) => visible.has(id));
        if (first) setCur(first);
      },
      { rootMargin: "-72px 0px -55% 0px" },
    );
    els.forEach((e) => io.observe(e));
    return () => io.disconnect();
  }, [ids, ready]);
  const jump = (id: string) => {
    setCur(id);
    lock.current = performance.now() + 700;
    document.getElementById(id)?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  };
  return { cur, jump };
}

const IDS = NAV.map(([id]) => id);

export function SettingsPage() {
  const q = useSettings();
  const ready = !q.isLoading && !!q.data;
  const { cur, jump } = useScrollSpy(IDS, ready);
  const navRef = useRef<HTMLElement>(null);
  // A link such as /settings#profile (the name in the sidebar) scrolls to its section once the page has loaded.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (ready && id && IDS.includes(id as never)) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [ready]);
  // On phones the nav is a horizontal scroller: keep the current chip in view.
  useEffect(() => {
    const a = navRef.current?.querySelector<HTMLElement>('[aria-current="true"]');
    const nav = navRef.current;
    if (a && nav && nav.scrollWidth > nav.clientWidth) nav.scrollTo({ left: a.offsetLeft - 16, behavior: "smooth" });
  }, [cur]);
  return (
    <>
      <PageHead title="Settings" sub="Everything the tracker calculates from, plus backups and imports." />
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
          <div className="st-layout">
            <nav className="st-nav" aria-label="Settings sections" ref={navRef}>
              {NAV.map(([id, label]) => (
                <a key={id} href={`#${id}`} aria-current={cur === id ? "true" : undefined} onClick={(e) => { e.preventDefault(); jump(id); }}>
                  {label}
                </a>
              ))}
            </nav>
            <div className="st-body">
              <ProfileSection />
              <AppearanceSection />
              <GoalsSection s={q.data!} />
              <PickScoreSection s={q.data!} />
              <WhatNextSection s={q.data!} />
              <BandsSection s={q.data!} />
              <PlatformsSection s={q.data!} />
              <PlatformIconsSection />
              <TagsSection />
              <AchievementsSection />
              <ArtSection />
              <SourcesSection />
              <PricesSection s={q.data!} />
              <NotificationsSection s={q.data!} />
              <BackupSection />
              <DataCheckSection />
              <ImportSection />
              <StartFreshSection />
              <DuplicatesSection />
              <SteamSection />
              <TimeSourcesSection />
              <ActivitySection />
              <AboutSection />
            </div>
          </div>
        </SettingsForm>
      )}
    </>
  );
}
