---
name: Pinar
description: Visual identity of Pinar (viewer, workspace, assistant and extension options); normative tokens in the front matter.
colors:
  background: "oklch(1 0 0)"
  foreground: "oklch(0.148 0.004 228.8)"
  card: "oklch(1 0 0)"
  primary: "oklch(0.5 0.134 242.749)"
  primary-foreground: "oklch(0.977 0.013 236.62)"
  secondary: "oklch(0.967 0.001 286.375)"
  muted: "oklch(0.963 0.002 197.1)"
  muted-foreground: "oklch(0.56 0.021 213.5)"
  accent: "oklch(0.963 0.002 197.1)"
  destructive: "oklch(0.577 0.245 27.325)"
  success: "oklch(0.58 0.15 155)"
  border: "oklch(0.925 0.005 214.3)"
  input: "oklch(0.925 0.005 214.3)"
  ring: "oklch(0.723 0.014 214.4)"
  card-foreground: "oklch(0.148 0.004 228.8)"
  popover: "oklch(1 0 0)"
  popover-foreground: "oklch(0.148 0.004 228.8)"
  secondary-foreground: "oklch(0.21 0.006 285.885)"
  accent-foreground: "oklch(0.218 0.008 223.9)"
  success-foreground: "oklch(0.985 0 0)"
  sidebar: "oklch(0.987 0.002 197.1)"
  sidebar-foreground: "oklch(0.148 0.004 228.8)"
  sidebar-primary: "oklch(0.588 0.158 241.966)"
  sidebar-primary-foreground: "oklch(0.977 0.013 236.62)"
  sidebar-accent: "oklch(0.963 0.002 197.1)"
  sidebar-accent-foreground: "oklch(0.218 0.008 223.9)"
  sidebar-border: "oklch(0.925 0.005 214.3)"
  sidebar-ring: "oklch(0.723 0.014 214.4)"
darkColors:
  background: "oklch(0.148 0.004 228.8)"
  foreground: "oklch(0.987 0.002 197.1)"
  card: "oklch(0.218 0.008 223.9)"
  primary: "oklch(0.443 0.11 240.79)"
  primary-foreground: "oklch(0.977 0.013 236.62)"
  secondary: "oklch(0.274 0.006 286.033)"
  muted: "oklch(0.275 0.011 216.9)"
  muted-foreground: "oklch(0.723 0.014 214.4)"
  accent: "oklch(0.275 0.011 216.9)"
  destructive: "oklch(0.704 0.191 22.216)"
  success: "oklch(0.64 0.15 155)"
  border: "oklch(1 0 0 / 10%)"
  input: "oklch(1 0 0 / 15%)"
  ring: "oklch(0.56 0.021 213.5)"
  card-foreground: "oklch(0.987 0.002 197.1)"
  popover: "oklch(0.218 0.008 223.9)"
  popover-foreground: "oklch(0.987 0.002 197.1)"
  secondary-foreground: "oklch(0.985 0 0)"
  accent-foreground: "oklch(0.987 0.002 197.1)"
  success-foreground: "oklch(0.148 0.004 228.8)"
  sidebar: "oklch(0.218 0.008 223.9)"
  sidebar-foreground: "oklch(0.987 0.002 197.1)"
  sidebar-primary: "oklch(0.685 0.169 237.323)"
  sidebar-primary-foreground: "oklch(0.293 0.066 243.157)"
  sidebar-accent: "oklch(0.275 0.011 216.9)"
  sidebar-accent-foreground: "oklch(0.987 0.002 197.1)"
  sidebar-border: "oklch(1 0 0 / 10%)"
  sidebar-ring: "oklch(0.56 0.021 213.5)"
typography:
  body-md:
    fontFamily: '"Inter Variable", sans-serif'
  label-sm:
    fontFamily: '"Inter Variable", sans-serif'
rounded:
  base: 0.45rem

# Deterministic gate (design-workflow skill)
x-parity:
  include: ["apps/server/src", "packages/ui/src", "apps/extension/src"]
  exclude:
    - "apps/server/src/lib/ui-locales/**"
    - "apps/server/src/lib/release-locales/**"
    - "apps/server/src/lib/help-locales/**"
  forbidden:
    - "text-\\[[^\\]]+\\]"
    - "(bg|text|border|ring|outline|fill|stroke|decoration|divide|from|via|to|shadow|accent|caret|placeholder)-\\[[^\\]]*(?:#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix|var)\\([^\\]]*\\))[^\\]]*\\]"
  allowed:
    - "text-[10px]"
    - "text-[11px]"
    - "text-[0.8rem]"
    - "text-[0.85em]"
    - "bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]"
    - "bg-[color-mix(in_oklch,var(--muted),var(--foreground)_5%)]"
    - "bg-[oklch(from_var(--primary)_0.93_calc(c*0.4)_h)]"
    - "bg-[oklch(from_var(--primary)_0.88_calc(c*0.5)_h)]"
    - "bg-[oklch(from_var(--primary)_0.3_calc(c*0.4)_h)]"
    - "bg-[oklch(from_var(--primary)_0.35_calc(c*0.5)_h)]"
    - "bg-[oklch(0.97_0.03_155)]"
    - "bg-[oklch(0.24_0.04_155)]"
    - "shadow-[0_0_0_1px_var(--sidebar-border)]"
    - "shadow-[0_0_0_1px_var(--sidebar-accent)]"
  cssFile: "packages/ui/src/styles.css"
  cssVars:
    colors.background: { selector: ":root", var: "--background" }
    colors.foreground: { selector: ":root", var: "--foreground" }
    colors.card: { selector: ":root", var: "--card" }
    colors.primary: { selector: ":root", var: "--primary" }
    colors.primary-foreground: { selector: ":root", var: "--primary-foreground" }
    colors.secondary: { selector: ":root", var: "--secondary" }
    colors.muted: { selector: ":root", var: "--muted" }
    colors.muted-foreground: { selector: ":root", var: "--muted-foreground" }
    colors.accent: { selector: ":root", var: "--accent" }
    colors.destructive: { selector: ":root", var: "--destructive" }
    colors.success: { selector: ":root", var: "--success" }
    colors.border: { selector: ":root", var: "--border" }
    colors.input: { selector: ":root", var: "--input" }
    colors.ring: { selector: ":root", var: "--ring" }
    rounded.base: { selector: ":root", var: "--radius" }
    typography.body-md.fontFamily: { selector: "@theme inline", var: "--font-sans" }
    typography.label-sm.fontFamily: { selector: "@theme inline", var: "--font-sans" }
    colors.card-foreground: { selector: ":root", var: "--card-foreground" }
    colors.popover: { selector: ":root", var: "--popover" }
    colors.popover-foreground: { selector: ":root", var: "--popover-foreground" }
    colors.secondary-foreground: { selector: ":root", var: "--secondary-foreground" }
    colors.accent-foreground: { selector: ":root", var: "--accent-foreground" }
    colors.success-foreground: { selector: ":root", var: "--success-foreground" }
    colors.sidebar: { selector: ":root", var: "--sidebar" }
    colors.sidebar-foreground: { selector: ":root", var: "--sidebar-foreground" }
    colors.sidebar-primary: { selector: ":root", var: "--sidebar-primary" }
    colors.sidebar-primary-foreground: { selector: ":root", var: "--sidebar-primary-foreground" }
    colors.sidebar-accent: { selector: ":root", var: "--sidebar-accent" }
    colors.sidebar-accent-foreground: { selector: ":root", var: "--sidebar-accent-foreground" }
    colors.sidebar-border: { selector: ":root", var: "--sidebar-border" }
    colors.sidebar-ring: { selector: ":root", var: "--sidebar-ring" }
    darkColors.background: { selector: '.dark, [data-theme=dark]', var: "--background" }
    darkColors.foreground: { selector: '.dark, [data-theme=dark]', var: "--foreground" }
    darkColors.card: { selector: '.dark, [data-theme=dark]', var: "--card" }
    darkColors.primary: { selector: '.dark, [data-theme=dark]', var: "--primary" }
    darkColors.primary-foreground: { selector: '.dark, [data-theme=dark]', var: "--primary-foreground" }
    darkColors.secondary: { selector: '.dark, [data-theme=dark]', var: "--secondary" }
    darkColors.muted: { selector: '.dark, [data-theme=dark]', var: "--muted" }
    darkColors.muted-foreground: { selector: '.dark, [data-theme=dark]', var: "--muted-foreground" }
    darkColors.accent: { selector: '.dark, [data-theme=dark]', var: "--accent" }
    darkColors.destructive: { selector: '.dark, [data-theme=dark]', var: "--destructive" }
    darkColors.success: { selector: '.dark, [data-theme=dark]', var: "--success" }
    darkColors.border: { selector: '.dark, [data-theme=dark]', var: "--border" }
    darkColors.input: { selector: '.dark, [data-theme=dark]', var: "--input" }
    darkColors.ring: { selector: '.dark, [data-theme=dark]', var: "--ring" }
    darkColors.card-foreground: { selector: '.dark, [data-theme=dark]', var: "--card-foreground" }
    darkColors.popover: { selector: '.dark, [data-theme=dark]', var: "--popover" }
    darkColors.popover-foreground: { selector: '.dark, [data-theme=dark]', var: "--popover-foreground" }
    darkColors.secondary-foreground: { selector: '.dark, [data-theme=dark]', var: "--secondary-foreground" }
    darkColors.accent-foreground: { selector: '.dark, [data-theme=dark]', var: "--accent-foreground" }
    darkColors.success-foreground: { selector: '.dark, [data-theme=dark]', var: "--success-foreground" }
    darkColors.sidebar: { selector: '.dark, [data-theme=dark]', var: "--sidebar" }
    darkColors.sidebar-foreground: { selector: '.dark, [data-theme=dark]', var: "--sidebar-foreground" }
    darkColors.sidebar-primary: { selector: '.dark, [data-theme=dark]', var: "--sidebar-primary" }
    darkColors.sidebar-primary-foreground: { selector: '.dark, [data-theme=dark]', var: "--sidebar-primary-foreground" }
    darkColors.sidebar-accent: { selector: '.dark, [data-theme=dark]', var: "--sidebar-accent" }
    darkColors.sidebar-accent-foreground: { selector: '.dark, [data-theme=dark]', var: "--sidebar-accent-foreground" }
    darkColors.sidebar-border: { selector: '.dark, [data-theme=dark]', var: "--sidebar-border" }
    darkColors.sidebar-ring: { selector: '.dark, [data-theme=dark]', var: "--sidebar-ring" }
---

## Overview

Pinar is a working tool for people who annotate web pages: calm, dense and
legible, with content (screenshots, pins, comments) as the protagonist. The
shared UI is shadcn on Base UI with preset `b5J6exi2i` (Nova style, mist neutral,
sky accent, Inter). The interface stays quiet: one accent color, neutral
surfaces, borders before shadows, and short copy.

The canonical prototype is the remote OpenPencil document "Pinar", reached
through the `open-pencil` MCP server (one page per proposal); this file governs
the production code.

## Colors

- Use the semantic tokens above, through Tailwind classes mapped in
  `packages/ui/src/styles.css` (`bg-background`, `text-muted-foreground`,
  `bg-primary`, `text-destructive`, …). This is the exhaustive vocabulary for
  `bg-`/`text-`/`border-`/`ring-` classes in `@pinar/ui` and the apps: surfaces
  (`background`, `card` + `card-foreground`, `popover` + `popover-foreground`,
  `sidebar` + `sidebar-foreground`), emphasis (`primary`, `secondary`, `muted`,
  `accent` and each `-foreground`), feedback (`destructive`, `success` +
  `success-foreground`) and structure (`border`, `input`, `ring`,
  `sidebar-border`, `sidebar-ring`, `sidebar-accent`,
  `sidebar-accent-foreground`, `sidebar-primary`,
  `sidebar-primary-foreground`). Never write a raw color utility: the gate
  refuses hex, rgb/rgba, hsl/hsla, oklch/oklab, lab/lch, color-mix and var()
  of a non-token in `bg`, `text`, `border`, `ring`, `outline`, `fill`,
  `stroke`, `decoration`, `divide`, `from`, `via`, `to`, `shadow`, `accent`,
  `caret` and `placeholder`.
- Named exceptions — the only arbitrary color utilities in production, listed
  in `x-parity.allowed`:
  - `bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)]` and its
    `muted` counterpart: hover of the shared Button and chat bubble surfaces,
    derived from the published tokens plus 5% foreground.
  - `bg-[oklch(from_var(--primary)_0.93_calc(c*0.4)_h)]` and `0.88`, plus
    `bg-[oklch(from_var(--primary)_0.3_calc(c*0.4)_h)]` and `0.35`: chat bubble
    surface and its hover in light and dark, derived from `--primary`.
  - `bg-[oklch(0.97_0.03_155)]` / `bg-[oklch(0.24_0.04_155)]`: the success
    badge fill of the shared Badge in light and dark, paired with
    `border-success/50 text-success`.
  - `shadow-[0_0_0_1px_var(--sidebar-border)]` /
    `shadow-[0_0_0_1px_var(--sidebar-accent)]`: the 1 px rail/menu outline in
    the shared Sidebar, using published sidebar tokens.
- Deliberate color keywords in shared variants (plain keywords, not arbitrary
  bracket utilities, so they are not entries in `x-parity.allowed`):
  - `bg-black/10` is the scrim of Dialog, AlertDialog and Sheet in both themes;
    no semantic token represents a theme-independent dim.
  - `text-white` is the PinBadge number over the caller-provided pin fill
    (`color` prop, normally `--primary`).
  - `transparent` is the no-surface reset: Tabs `line` list and its active
    trigger, and transparent borders/backgrounds in Button, Badge, Bubble,
    Input, Textarea, Select, Combobox, Cascader, InputGroup and Toggle;
    `text-transparent` masks the shimmer gradient and
    `focus-visible:border-transparent` resets the GlobalSettingsDialog focus
    border.
  - `current` / `inherit` inherit the semantic color: `fill-current` in
    PinBadge, prompt input and heart icons, `text-current` in Checkbox and the
    Landing/SignIn icons, and `focus-within:border-inherit` in InputGroup.
- Existing warning and status palette exceptions, to migrate later to semantic
  tokens; they are plain Tailwind palette utilities, not entries in
  `x-parity.allowed`, and are not a pattern for new code:
  - Shared Badge `warning` variant (`packages/ui/src/components/badge.tsx:23`):
    `bg-amber-500/15 text-amber-600 dark:text-amber-400`, used by the
    irreversible-proposal badge in `AssistantProposalCard.tsx:293` and
    `AssistantBatchProposalCard.tsx:299`.
  - Amber/blue theme status icons in global settings
    (`GlobalSettingsDialog.tsx:842–843`) and the extension options
    (`OptionsApp.tsx:833`); green status text in the collaboration dialogs
    (`CollectionCollaboratorsDialog.tsx:437`, `CollectionInvitationsDialog.tsx:143`);
    slate in the extension account preview (`AccountPreviewCard.tsx:42`).
  - Successful install-command copy (`text-emerald-500` in
    `OptionsApp.tsx:753`) and truncated-snapshot warning
    (`border-amber-500/40 bg-amber-500/10` in `PinStructure.tsx:93`).
  - Confirmed-purchase check (`text-emerald-500` in `Success.tsx:69`) and the
    donation heart (`fill-pink-500 text-pink-500` in `ServerFooter.tsx:46`).
  - Shared Button donation variants (`button.tsx:24,26`): `coffee` uses
    `border-amber-200 bg-amber-50/50 text-amber-600 hover:bg-amber-100
    dark:border-amber-900 dark:bg-amber-950/20 dark:text-amber-400
    dark:hover:bg-amber-950/40`, and `sponsor` uses the matching pink scale
    (`border-pink-200 bg-pink-50/50 text-pink-600 hover:bg-pink-100
    dark:border-pink-900 dark:bg-pink-950/20 dark:text-pink-400
    dark:hover:bg-pink-950/40`); used by the donation actions in
    `OptionsApp.tsx:910`, `ServerFooter.tsx:55,63` and
    `AccountPreviewCard.tsx:187,191`.
- `primary` (sky) marks the one main action of a view and the selected state.
  `destructive` is only for irreversible actions and their warnings. `success`
  is only for a completed state.
- Both themes are first-class: light (`:root`) and dark (`.dark` /
  `[data-theme=dark]`). Every UI change is reviewed in both.

## Typography

- One family: Inter Variable (`font-sans`). The normative token
  `typography.*.fontFamily` is mapped to the value Tailwind actually consumes:
  `--font-sans` inside `@theme inline`, used by `html { @apply font-sans; }`.
  No second display font and no alias variable in `:root`.
- Sizes are Tailwind's default scale and non-token policy: `text-sm`
  (0.875rem) is the body of the app, `text-xs` (0.75rem) the secondary text,
  badges and metadata; `text-base` and larger only for headings, empty states
  and the marketing pages. A missing size is a proposed change to this file.
- Arbitrary sizes are forbidden in every form (`text-[13px]`,
  `text-[length:13px]`, `text-[clamp(...)]`, `text-[0.8rem]`). Exhaustive
  exceptions (`x-parity.allowed`):
  - `text-[11px]` and `text-[10px]`: pin badges and counters (`pin-badge.tsx`);
    footer and timeline metadata (`ServerFooter`, `ReproductionTimeline`);
    compact labels, chips, kbd and section headers in the extension options
    (`OptionsApp`, `AccountPreviewCard`, `AccountStatesPreview`); history
    sidebar labels and badges (`HistorySidebar`); settings section headings
    (`settings.tsx`); evidence stack traces (`PinEvidence`); the styles panel in
    `PinStructure.tsx`; inline code in Help and WebViewer; assistant notices
    (`AssistantNotices`); compact badges (`AggregateViewer`).
  - `text-[0.8rem]`: the shadcn Button and Toggle small sizes in `@pinar/ui`.
  - `text-[0.85em]`: inline code inside chat markdown, relative to its text.

## Layout

- Spacing is non-token policy: Tailwind's 4 px grid (1 unit = 0.25rem = 4 px at
  the 16 px root); prefer `gap-*` in flex/grid over margins between siblings.
- Panels (assistant, session review, settings) are content-driven in height
  and must reflow at the narrow widths of the side panel and the mobile sheet
  without horizontal overflow.

### Conflicting visual priorities

1. Content legibility before decoration.
2. Spacing before borders; borders before shadows.
3. Content-driven geometry before fixed heights.
4. Reusing an existing `@pinar/ui` variant before a new one.

## Elevation & Depth

Surfaces are flat. Cards and panels use `bg-card` with a `border`; shadows are
reserved for floating layers (popover, dropdown, dialog, toast) and the
annotation overlay.

## Shapes

- Base radius `--radius` = 0.45rem; Tailwind `rounded-sm`…`rounded-4xl` derive
  from it. `rounded-lg` is the default for cards and controls; `rounded-full`
  only for avatars, pins/badges counters and pill buttons.
- The Switch keeps its intentionally less rounded geometry.

## Components

- **Session review** (extension): opaque cards consistent with the viewer
  annotation panel: numbered pin, selected element/region, page title, path,
  editable comment, screenshot thumbnail and an accessible X aligned with the
  title. No workflow-status badges (such as Open).
- **Annotation overlay** (extension): leaves page selection unobstructed; no
  page/pin counter in the toolbar; session review replaces the toolbar; controls
  stay consistent with the composer.
- **Assistant proposals**: irreversible actions show a one-line warning ("Não
  dá para desfazer.") and a solid destructive button that names the action and
  its count; no extra "I understand…" checkbox.
- **Assistant steps** (PIN-116, PIN-121): pending questions and confirmations
  replace the composer with one card: "Etapa N de M — pergunta", a ‹ N de M ›
  pager and an ×, numbered options (recommended first and highlighted), a
  free-text row with microphone, and one pill button (Pular / Próximo / the
  action). The free-text row is the normal composer input: no pencil, the same
  microphone and a round arrow-up submit with a tooltip; the pill stays for
  step navigation while the row is empty. While voice is active the shared
  voice bar occupies the footer of the same bordered input surface: the
  textarea stays mounted and disabled so its selection survives. Selection,
  highlight and focus never change an option's box size, and the list shows a
  scrollbar only when its content really exceeds the height. Answer messages
  turn each `> ` question into a left-bordered, spaced quote that keeps the
  bubble's own foreground (muted text on the blue bubble fails contrast), with
  its answer in normal text below.
- **Assistant voice (PIN-121, PIN-123)**: the shared voice session bar shows
  X, mic with `Ns / 120s`, a 48-bar wave driven by the microphone level, and
  square stop inside the input surface. On the assistant step, the composer
  and the pin discussion the bar is a footer row inside the same bordered
  editor/composer; the pin editor stays mounted and disabled while voice runs.
  The wave replaces the old pulsing
  destructive dot (owner correction). While transcribing the bars animate on
  their own and stop becomes a spinner; `prefers-reduced-motion` disables both
  the level transition and the processing animation. The wave shrinks first at
  narrow widths; bars use `bg-primary` with level-driven opacity and
  `dark:bg-sidebar-primary` so the brighter blue stays visible on the dark
  input surface (owner correction). X starts at the textarea text inset, with
  no hidden leading slot.
- **Assistant trace (PIN-121)**: consecutive steps with the same label and
  status render as one row with a muted `×N` count; a different status or a
  non-consecutive repeat stays its own row.
- **Assistant history rows (PIN-121)**: the active thread is marked by the
  row's background only (no check icon), and the delete button sits inside the
  same rounded row, at its right edge. The delete button has its own hover
  surface, `bg-input` in both themes (darker than the muted row in light,
  lighter in dark), so it stays visible over the row's hover and active
  background, like the header's icon buttons.
- **Focus**: opening a panel never focuses or outlines its container; visible
  focus stays on interactive controls.

## Do's and Don'ts

- Do use the shared components from `@pinar/ui` and their variants.
- Do review every UI change in light and dark, at the narrow panel width.
- Don't add raw color utilities, arbitrary font sizes or one-off radii.
- Don't add workflow-status badges to the extension review.
- Don't add a second confirmation box to destructive actions.
- Don't use shadows on cards that sit in the page flow.
- Don't add a pencil, a text submit button or a separate voice row to the
  assistant step card; reuse the composer's arrow-up submit and put voice in
  the footer of the same input surface.
- Don't grow or shrink an option row on selection, highlight or focus, and
  don't mark the active history thread with an icon next to its background.
