import { type ReactNode, useEffect, useState } from "react";
import { SUPPORTED_LANGUAGES } from "@pinar/shared";
import { Link } from "@tanstack/react-router";
import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PinarMark,
} from "@pinar/ui";
import { useAuthSessionState } from "@/lib/auth-session";
import { useServerI18n } from "@/lib/i18n";
import { pinarRuntime, publicHeaderCta, publicHeaderShowsPlans } from "@/lib/server-header";
import CheckIcon from "~icons/lucide/check";
import LanguagesIcon from "~icons/lucide/languages";
import HelpCircleIcon from "~icons/lucide/circle-help";
import HomeIcon from "~icons/lucide/house";
import LogInIcon from "~icons/lucide/log-in";
import MenuIcon from "~icons/lucide/menu";
import MoonIcon from "~icons/lucide/moon";
import PanelsTopLeftIcon from "~icons/lucide/panels-top-left";
import NewspaperIcon from "~icons/lucide/newspaper";
import GitHubIcon from "~icons/radix-icons/github-logo";
import SunIcon from "~icons/lucide/sun";
import TagIcon from "~icons/lucide/tags";

type ServerPage = "help" | "home" | "pricing" | "releases" | "signIn";

export interface ServerHeaderProps {
  actions?: ReactNode;
  activePage?: ServerPage;
  context?: ReactNode;
}

export function ServerHeader({ actions, activePage, context }: ServerHeaderProps) {
  const { language, languageName, setLanguage, t } = useServerI18n();
  const sessionState = useAuthSessionState();
  const session = sessionState === "unknown" ? null : sessionState;
  const runtime = pinarRuntime();
  const headerCta = publicHeaderCta(session, runtime);
  // Width reserved by the neutral CTA placeholder while the session is
  // unknown: icon + gap of the real CTA plus the longer of the two labels,
  // so the header does not shift when the real button appears.
  const ctaPlaceholderWidth = `calc(1.125rem + ${Math.max(t("common.openApp").length, t("common.signIn").length)}ch)`;
  const showPlans = publicHeaderShowsPlans(runtime);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    setIsDark(document.documentElement.classList.contains("dark"));
  }, []);

  function toggleTheme() {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    document.documentElement.setAttribute("data-theme", nextDark ? "dark" : "light");
    localStorage.setItem("pinar-theme", nextDark ? "dark" : "light");
  }

  return (
    <header className="relative z-30 shrink-0 border-b bg-card/95 backdrop-blur">
      <div className="relative mx-auto flex h-14 w-full max-w-6xl items-center gap-4 px-5">
        <Link aria-label={t("common.pinarHome")} className="flex shrink-0 items-center gap-2" preload="intent" to="/">
          <PinarMark className="size-5" />
          <span className="text-sm font-bold">Pinar</span>
        </Link>

        <nav
          aria-label={t("common.primaryNavigation")}
          className={cn("hidden shrink-0 items-center gap-1 md:flex", !context && "absolute left-1/2 -translate-x-1/2")}
        >
          <Button
            render={<Link activeOptions={{ exact: true }} aria-current={activePage === "home" ? "page" : undefined} preload="intent" to="/" />}
            size="sm"
            variant={activePage === "home" ? "secondary" : "ghost"}
          >
            <HomeIcon data-icon="inline-start" />
            {t("common.home")}
          </Button>
          {showPlans ? (
            <Button
              render={<Link aria-current={activePage === "pricing" ? "page" : undefined} preload="intent" to="/pricing" />}
              size="sm"
              variant={activePage === "pricing" ? "secondary" : "ghost"}
            >
              <TagIcon data-icon="inline-start" />
              {t("common.plans")}
            </Button>
          ) : null}
          <Button
            render={<Link activeOptions={{ exact: true }} aria-current={activePage === "releases" ? "location" : undefined} preload="intent" to="/releases" />}
            size="sm"
            variant={activePage === "releases" ? "secondary" : "ghost"}
          >
            <NewspaperIcon data-icon="inline-start" />
            {t("common.releases")}
          </Button>
          <Button
            render={<Link activeOptions={{ exact: true }} aria-current={activePage === "help" ? "location" : undefined} preload="intent" to="/help" />}
            size="sm"
            variant={activePage === "help" ? "secondary" : "ghost"}
          >
            <HelpCircleIcon data-icon="inline-start" />
            {t("common.help")}
          </Button>
        </nav>

        {context ? <div className="min-w-0 flex-1 border-l pl-4">{context}</div> : <div className="flex-1" />}

        <div className="flex shrink-0 items-center gap-2">
          {actions}
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button aria-label={t("common.primaryNavigation")} className="md:hidden" size="icon-sm" variant="ghost" />}>
              <MenuIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="md:hidden">
              <DropdownMenuItem render={<Link activeOptions={{ exact: true }} preload="intent" to="/" />}><HomeIcon />{t("common.home")}</DropdownMenuItem>
              {showPlans ? (
                <DropdownMenuItem render={<Link preload="intent" to="/pricing" />}><TagIcon />{t("common.plans")}</DropdownMenuItem>
              ) : null}
              <DropdownMenuItem render={<Link activeOptions={{ exact: true }} preload="intent" to="/releases" />}><NewspaperIcon />{t("common.releases")}</DropdownMenuItem>
              <DropdownMenuItem render={<Link activeOptions={{ exact: true }} preload="intent" to="/help" />}><HelpCircleIcon />{t("common.help")}</DropdownMenuItem>
              {headerCta === "open-app" ? (
                <DropdownMenuItem render={<Link preload="intent" search={{ session: undefined }} to="/app" />}><PanelsTopLeftIcon />{t("common.openApp")}</DropdownMenuItem>
              ) : (
                <DropdownMenuItem render={<Link preload="intent" search={{ returnTo: "/app" }} to="/sign-in" />}><LogInIcon />{t("common.signIn")}</DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  aria-label={t("common.language")}
                  size="icon-sm"
                  title={`${t("common.language")}: ${languageName(language)}`}
                  variant="ghost"
                />
              }
            >
              <LanguagesIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                {SUPPORTED_LANGUAGES.map((candidate) => (
                  <DropdownMenuItem key={candidate} onClick={() => setLanguage(candidate)}>
                    <span className="flex-1">{languageName(candidate)}</span>
                    {candidate === language && <CheckIcon />}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button aria-label={t("common.toggleTheme")} size="icon-sm" title={t("common.toggleTheme")} variant="ghost" onClick={toggleTheme}>
            {isDark ? <SunIcon /> : <MoonIcon />}
          </Button>
          <Button
            aria-label="GitHub"
            className="hidden sm:inline-flex"
            render={<a href="https://github.com/zommehq/pinar" rel="noopener noreferrer" target="_blank" />}
            size="icon-sm"
            title="GitHub"
            variant="ghost"
          >
            <GitHubIcon />
          </Button>
          {sessionState === "unknown" ? (
            // The server could not resolve the session: a neutral
            // placeholder that reserves the CTA width without asserting
            // "sign in" or "open app".
            <Button
              aria-hidden="true"
              className="hidden md:inline-flex"
              data-auth-cta="placeholder"
              disabled
              size="sm"
              variant="pro"
            >
              <span aria-hidden="true" style={{ inlineSize: ctaPlaceholderWidth }} />
            </Button>
          ) : headerCta === "open-app" ? (
            <Button
              className="hidden md:inline-flex"
              data-auth-cta="open-app"
              render={<Link preload="intent" search={{ session: undefined }} to="/app" />}
              size="sm"
              variant="pro"
            >
              <PanelsTopLeftIcon data-icon="inline-start" />
              {t("common.openApp")}
            </Button>
          ) : (
            <Button
              className="hidden md:inline-flex"
              data-auth-cta="sign-in"
              render={<Link aria-current={activePage === "signIn" ? "page" : undefined} preload="intent" search={{ returnTo: "/app" }} to="/sign-in" />}
              size="sm"
              variant="pro"
            >
              <LogInIcon data-icon="inline-start" />
              {t("common.signIn")}
            </Button>
          )}
        </div>
      </div>
    </header>
  );
}
