import type { ReleaseLocale } from "../release-content";

const locale = {
  ui: {
    allReleases: "All releases",
    backToReleases: "Back to releases",
    firstRelease: "This is the first release",
    historyDescription: "Open the history to see every published tag.",
    latestRelease: "You’re on the latest",
    metaDescription: "Official notes for every tagged Pinar release.",
    next: "Next",
    pageDescription:
      "Every note maps to a published version or the next prepared release, without mixing in unrelated work.",
    pageTitle: "What’s new in Pinar",
    previous: "Previous",
    releaseNavigation: "Release navigation",
    releaseNotFound: "Release not found",
    releaseNotFoundDescription: "This release is not in the published history.",
    upcomingRelease: "Upcoming · not released yet",
    viewDetails: "View details",
    whatChanged: "What changed",
  },
  releases: {
    "v0.11.2": {
      changes: {
        "release-integration-checks": {
          description:
            "The integration pull request runs the release tests once before changes reach the main branch.",
          title: "Release checks before merge",
        },
        "test-directory-cleanup": {
          description:
            "Installation and browser tests remove the temporary directories they create and preserve diagnostic files when a test fails.",
          title: "Cleanup after automated tests",
        },
      },
      summary:
        "This update improves the release checks and how automated tests clean up temporary files.",
      title: "Maintenance update",
    },
    "v0.11.1": {
      changes: {
        "desktop-release-windows": {
          description:
            "Update on macOS, Windows, or Linux to get the v0.11.0 changes on desktop; this version fixes the Windows installer build that blocked the v0.11.0 desktop release.",
          title: "Desktop apps for macOS, Windows, and Linux",
        },
      },
      summary:
        "The desktop apps for macOS, Windows, and Linux are now published with everything announced in v0.11.0; this version fixes the Windows installer build that kept that desktop release from being published.",
      title: "The v0.11.0 changes, now on your desktop",
    },
    "v0.11.0": {
      changes: {
        "public-source-licensing": {
          description:
            "The source code is published at github.com/zommehq/pinar under the Functional Source License, Version 1.1, MIT Future License (FSL-1.1-MIT): public, source-available code that converts to the MIT license two years after each release. Pinar Cloud now asks for a new acceptance of the 2026-11-27 terms. The install scripts verify the release manifest and each artifact's sha256 before installing or running anything.",
          title: "Pinar's source code is public",
        },
        "assistant-code-mode": {
          description:
            "With PINAR_ASSISTANT_CODE_MODE=on, the assistant drives its tools through code mode, and the local MCP now defaults to it: the catalog lists only pinar.search and pinar.execute, agents write JavaScript with up to 50 write attempts per run (writes take effect immediately and are not transactional; the result counts the writes that succeeded), each run is capped at a 20,000-character script and 128 host calls, and a failing script returns an error carrying the status, the code, the writes and the host calls instead of a successful result. The same surface is available in Pinar Cloud with PINAR_MCP_CODE_MODE=on; PINAR_MCP_CODE_MODE=off restores the classic catalog.",
          title: "Code mode in the assistant and the MCP",
        },
        "assistant-sequence-cards": {
          description:
            "Questions and confirmations no longer pile onto one composer: the assistant asks one at a time, with a step counter (Step n of m), previous and next navigation, skip, and a free-text answer, so you can go through the list one card at a time.",
          title: "Ask and confirm step by step",
        },
        "assistant-history-polish": {
          description:
            "Replayed turns keep the question's text, the history records whether a card's text was written by the model or is a fallback instead of dropping it, a GFM-heavy preamble no longer duplicates the question, and an answer that claims a proposal the turn did not create is flagged below the reply. The prompt now asks for the choices as a card (not plain-text options), keeps a reply that asks and a follow-up confirm in the history, and answers without tools on the last step of a turn; its messages align with the prompt box, the trash button has its own hover surface, and the OpenAI fallback chain gains another model.",
          title: "A more faithful assistant",
        },
        "ai-settings-model-list": {
          description:
            "AI settings offer the models your endpoint actually exposes as a list, with free text as the alternative. Models are filtered by kind (a language model for the assistant, a transcription model for voice), unknown types no longer hide a model from the fields, and saving “Disabled” confirms the AI is off without asking for a key. When you save without testing, the confirmation no longer claims a tested connection. Local calls to the OpenCode Go endpoint now send the session header, so chat, transcription, model listing, connection tests and pin image descriptions work there.",
          title: "A model list that fits your endpoint",
        },
        "voice-recording-bar": {
          description:
            "The pin comment editor now shows the recording bar with the waveform and the elapsed time out of the limit (“Ns / 120s”), like the extension, and the meter switches off cleanly when recording ends.",
          title: "A voice bar that matches the extension",
        },
        "cloud-shot-privacy": {
          description:
            "A shot is now served only to the session that created it: cache on links is private, the server assembles the shot URL, and Pinar Cloud no longer trusts the client-supplied shot ID or byte size. Image 404s and token-authenticated reads are no longer cached, and each session's ID is reserved atomically before accessing the image.",
          title: "Cloud shots stay private to their sessions",
        },
        "local-collections-api": {
          description:
            "The local server now answers GET /api/collections/:id, so scripts and tooling can fetch a collection instead of only listing or creating blindly. The CLI and the tray app also pin the local server's bind to 127.0.0.1 even when the environment exports HOST or NITRO_HOST, so it stays reachable only from its own machine. On a self-hosted EdgeR install, the installer now takes the hosts behind AI_BASE_URL and S3_ENDPOINT (https only, deduplicated) into the deployed manifest's allowNet egress list.",
          title: "Read a collection locally, with the server's hosts kept tight",
        },
      },
      summary:
        "The assistant now asks and confirms step by step, stays faithful in history, and answers even at the step cap. The local MCP runs code mode by default, and Pinar Cloud offers it with PINAR_MCP_CODE_MODE=on; AI settings offer a filtered model list, the voice bar matches the extension, cloud shots stay private to their sessions, and Pinar's source code is public under FSL-1.1-MIT — with a new acceptance required in Pinar Cloud.",
      title:
        "An assistant that asks step by step, MCP code mode, and Pinar's source code goes public",
    },
    "v0.10.1": {
      changes: {
        "assistant-history-view": {
          description:
            "Conversation history fills the assistant panel, with Back, a highlight for the current conversation, and loading, empty and retry states.",
          title: "Open history in its own view",
        },
        "assistant-history-preservation": {
          description:
            "Your draft, reading position and response in progress stay intact while history is open. Escape closes the deletion confirmation separately from history, including on narrow screens.",
          title: "Return without losing your place",
        },
      },
      summary: "Browse conversations without crowding the current answer.",
      title: "Conversation history in its own view",
    },
    "v0.10.0": {
      changes: {
        "assistant-batches": {
          description:
            "The assistant groups moves of sessions and deletions of collections into one proposal. Open the full list, filter it and remove items before confirming. Updating the selection creates a new proposal without executing it. Deleting collections keeps their sessions and pins in the Inbox.",
          title: "Review a batch and confirm it once",
        },
        "assistant-batch-results": {
          description:
            "Each batch shows progress and the outcome of its items. When some items fail, you can prepare a new proposal for the proven failed or unattempted items without repeating successes. Available undo is kept for completed moves. If an outcome is uncertain, check it before trying again; it is not offered for automatic retry.",
          title: "Follow progress and review partial results",
        },
        "assistant-response-order": {
          description:
            "Proposal cards appear before the full explanation, including while the assistant is still writing. You can confirm a ready proposal while text continues. Stopping the answer keeps an already prepared proposal available and your chosen scroll position is preserved.",
          title: "Read the explanation after the proposal cards",
        },
        "capture-export-order": {
          description:
            "Copied session context lists its captures in creation order, with the corresponding page text, pins and viewer references kept together. Capture and pin identifiers are preserved.",
          title: "Copy captures in creation order",
        },
      },
      summary:
        "Review and confirm batches once, follow each result, and read explanations after the proposal cards. Copied captures keep their creation order.",
      title: "One confirmation for each batch",
    },
    "v0.9.8": {
      changes: {
        "macos-install-launcher": {
          description:
            "The distributed macOS app now comes with the normal launcher, so after you quit Pinar, the next opening behaves normally. The installer run from a checkout asks you to quit Pinar before replacing it when it is running, and after launching it checks that the expected version actually started; when it did not, it says what it found instead of looking successful.",
          title: "The macOS app reopens normally, and the installer checks the new version",
        },
        "agent-session-start": {
          description:
            "In the Pinar repository, starting a new agent session no longer shows an error from a project hook that pointed at a script that no longer exists. Pinar keeps starting the local server as before.",
          title: "Agent sessions in the Pinar repository start without the old hook error",
        },
      },
      summary:
        "The distributed macOS app now comes with the normal launcher, so quitting Pinar and opening it again behave normally. The installer run from a checkout asks you to quit Pinar first and checks that the new version actually started. In the Pinar repository, new agent sessions start without the old hook error.",
      title: "A macOS app that reopens normally, an installer that checks the new version, and cleaner agent session starts",
    },
    "v0.9.7": {
      changes: {
        "collection-access": {
          description:
            "Share links and collaborators use a single dialog with skeletons while loading, clear empty states, and responsive cards. Published links keep copy and revoke actions together.",
          title: "Manage collection access in one dialog",
        },
        "assistant-state": {
          description:
            "The header button stays highlighted while the assistant panel is open, including after the pointer moves away.",
          title: "See when the assistant is open",
        },
        "pricing-clarity": {
          description:
            "The regional price badge sits with the Pro offer, and the trial details and plan comparison are easier to read. Prices and trial rules are unchanged.",
          title: "Find regional pricing and trial details",
        },
        "agent-connections": {
          description:
            "Legacy MCP sessions keep working when requests reach another server process. Connection limits are shared fairly between accounts.",
          title: "Keep agent connections working across processes",
        },
        "desktop-updates": {
          description:
            "Update publication rejects a macOS or Windows manifest whose version differs from the release tag before sending any files. Local prerelease builds are checked against their own product version.",
          title: "Verify desktop update versions before publication",
        },
        "legal-links": {
          description: "The /legal address now takes you directly to the terms of use.",
          title: "Open the terms from the legal address",
        },
      },
      summary:
        "Collection sharing and collaborator management have clearer loading and empty states. The assistant button stays highlighted while its panel is open, pricing details are easier to find, agent connections are more reliable, and desktop update metadata is checked before publication.",
      title: "Clearer collection access and safer desktop updates",
    },
    "v0.9.6": {
      changes: {
        "assistant-stop": {
          description:
            "Stopping the assistant now stops the answer on the server too, so it no longer keeps running and locking the conversation. The partial answer is kept and marked as stopped. Reopening a conversation while an answer is running shows that the assistant is still answering.",
          title: "Stop now stops the answer on the server",
        },
        "assistant-preferences": {
          description:
            "The web assistant in Pinar Cloud can propose changes to your preferences. Each proposal lists the changed preferences, with the old and new values, for you to confirm, and you can undo the change. This is not available in the local assistant.",
          title: "Confirm and undo preference changes in Pinar Cloud",
        },
        "api-key-scope-picker": {
          description:
            "In Settings → API keys, choose Read, Manage content, Full, or Custom when creating a key. Custom lets you choose Read and Write for each resource. The list shows each key’s preset or scope count and which key created it, and History shows key creation and revocation.",
          title: "Choose API key scopes in Settings",
        },
        "cloud-mcp-account-tools": {
          description:
            "With the matching scopes, API keys can create, list and revoke child keys through Pinar Cloud MCP, list, invite and revoke collection collaborators, list shares, and read and update delivery preferences. A child key cannot have more access or a later expiry than its parent; revoking a key also revokes its children, and key actions are recorded in an audit history. Invitations are limited to 20 per hour per account, and only the invited person can accept. The web assistant can read shares, preferences and collaborators, but cannot manage keys or invite collaborators.",
          title: "More account tools through Pinar Cloud MCP",
        },
        "sign-in-errors": {
          description:
            "Sign-in errors now appear in your language on the site, in the form that works without JavaScript, and in the extension. A wrong code gets the same answer regardless of its state. If the extension was not installed from an official source, it explains how to reinstall from the Chrome Web Store.",
          title: "Sign-in errors in your language",
        },
        "security-hardening": {
          description:
            "Public share links only show records belonging to the person who shared them. Your saved AI provider key is only sent to the address it was saved for. The extension keeps using the local Pinar that proved its identity instead of another process on a nearby port, and turns off the microphone when the provider key is removed. Oversized voice uploads are refused before being read.",
          title: "Safer shares, saved keys and voice",
        },
        "desktop-downloads": {
          description:
            "If you use v0.9.5 or older, this update will not arrive automatically: reinstall once with the install script or the installer from pinar.dev; updates are automatic again after that. Desktop downloads and automatic updates now come from releases.pinar.dev. The Windows app uses the new Bun runtime and recognizes its own running instance more reliably.",
          title: "Desktop updates require a one-time reinstall",
        },
      },
      summary:
        "Stop now stops the assistant on the server, preferences can be changed with confirmation and undo in Pinar Cloud, and Settings gains API key scopes and history. Cloud MCP gets more account tools, sign-in errors appear in your language, security is tighter, and desktop downloads move to releases.pinar.dev. If you use v0.9.5 or older, this update will not arrive automatically: reinstall once with the install script or the installer from pinar.dev; updates are automatic again after that.",
      title: "A Stop that really stops, API key scopes in Settings, and more Cloud MCP tools",
    },
    "v0.9.5": {
      changes: {
        "sign-in-without-js": {
          description:
            "Signing in with an email code works even when the page does not finish loading, such as in an older browser, on a slow connection, or with JavaScript blocked. Forms submit directly and the page returns with the next step or an error message. Your email address does not appear in the page address.",
          title: "Sign in by email even when the page has not finished loading",
        },
        "api-keys": {
          description:
            "In Settings, “Agent access” is now called “API keys”: the same key works for agents through MCP and for API integrations. When creating a key, you can choose “No expiration” or any date in the date picker, instead of the previous 90-day limit.",
          title: "API keys with your choice of expiration date",
        },
        "api-key-scopes": {
          description:
            "The Read, Manage, Share, and Full permissions for API keys now work as scopes over projects, collections, batches, sessions, pins, comments, and shares. Existing keys keep exactly the access they had. In Pinar Cloud MCP, each key only sees the tools its scopes allow; you can also narrow that list with ?toolsets= in the MCP address. Errors now include a stable code your integrations can recognize. New keys start with pinar_ak_; older keys starting with pak_ remain valid.",
          title: "API keys now work through scopes",
        },
        "voice-web": {
          description:
            "In the web app, you can record a voice comment on a pin and in the assistant. Stopping the recording inserts the transcribed text into the field for you to review, without sending it automatically.",
          title: "Record voice comments in the web app",
        },
        "assistant-panel": {
          description:
            "The assistant panel has been redesigned: the conversation follows the response as it arrives, suggestions become buttons, and change proposals make confirmation clearer. Every final response has a Copy action.",
          title: "An assistant conversation that is easier to follow",
        },
        "extension-voice": {
          description:
            "In the extension, when transcription cleanup is on, the cleaned-up text goes straight into the comment, without a suggestion step. The option is in the Capture tab, and while recording, the send button is replaced by the stop button.",
          title: "Cleaned-up transcription goes straight into the extension comment",
        },
        "windows-tray": {
          description:
            "On Windows, the tray app replaces an already running local server if it is a different version, instead of staying tied to it.",
          title: "The Windows app replaces a local server running a different version",
        },
      },
      summary:
        "API keys keep their existing permissions, now implemented as scopes, and gain your choice of expiration date. The web app gets voice comments and a redesigned assistant panel. Email sign-in works even when the page has not finished loading, voice in the extension is more direct, and the Windows app replaces a local server running a different version.",
      title: "API keys, voice comments in the web app, and more reliable sign-in",
    },
    "v0.9.4": {
      changes: {
        "cloud-own-endpoint-removed": {
          description:
            "Pinar Cloud no longer offers your own AI endpoint in Settings → AI Assistant. The assistant, voice transcription, written reproduction steps, pin search, and the automatic collection choice now always use Pinar's AI with credits, and “Use Pinar credits” no longer appears. Endpoints and API keys saved in Pinar Cloud are deleted with this version. The local app keeps using the AI endpoint you configure there.",
          title: "Your own AI endpoint leaves Pinar Cloud",
        },
        "ai-legal-shorter": {
          description:
            "The Privacy Policy, the Terms of Service, and the Service Providers and Subprocessors page no longer describe your own endpoint, and their AI section is shorter: for third-party data in what you capture, you are the controller and are responsible for its legal basis, also when you use the AI features of Pinar Cloud, and Pinar processes that content as a processor. If you use Pinar Cloud, you accept the updated documents again.",
          title: "Shorter AI section in the legal documents",
        },
        "mobile-viewer-settings": {
          description:
            "On phones, the page link in the capture viewer is cut with an ellipsis inside its space and opens the page again, instead of sitting under the viewer's buttons. In Settings, each row shows its title and description above the field, which takes the full width, and the save notice no longer covers the Save button. On larger screens nothing changes.",
          title: "Page link and Settings rows fixed on phones",
        },
      },
      summary:
        "Pinar Cloud no longer offers your own AI endpoint, and its saved keys are deleted. The legal documents have a shorter AI section, with renewed acceptance for Pinar Cloud. On phones, the page link in the capture viewer and the Settings rows work again.",
      title: "Pinar Cloud AI runs on credits only, with shorter AI terms",
    },
    "v0.9.3": {
      changes: {
        "collection-create-waits": {
          description:
            "In the workspace, opening “New collection” before your projects have loaded no longer closes the dialog without creating anything or loses the name you typed: “Create” stays disabled until the project is loaded, and the name stays in the field.",
          title: "New collection waits for your projects to load",
        },
        "byok-own-address-ignored": {
          description:
            "An own endpoint saved with Pinar’s own address (pinar.dev) is no longer used by the assistant or the other AI features: those requests go through Pinar’s AI and use credits. To use an endpoint of your own, save its URL in Settings → AI Assistant.",
          title: "An own endpoint with Pinar’s address is no longer used",
        },
      },
      summary:
        "“Create” in the new collection dialog waits for your projects to load and keeps the name you typed. An own endpoint saved with Pinar’s own address is no longer used, and those requests go through Pinar’s AI with credits.",
      title: "New collection waits for your projects to load",
    },
    "v0.9.2": {
      changes: {
        "assistant-panel-steps": {
          description:
            "While the assistant works, the panel shows what it is doing, with each lookup as a step: a done step gets a check, and a step that failed reads “not completed”. When the answer arrives, the steps fold into one line, such as “3 steps”, that you can open. After 20 seconds without progress, the panel says it is taking longer than usual. Stopping an answer keeps what was already written and marks it “Answer interrupted”, with “Try again”. Code blocks in answers have a copy button, a failed answer shows “Try again” as an icon beside the message, and running out of credits shows its own card with the link to buy more.",
          title: "The assistant shows each step and keeps interrupted answers",
        },
        "sidebar-count-cap": {
          description:
            "In the workspace sidebar, a session count above 999 now reads “999+”, so it no longer covers the name or the actions button, on phones and on larger screens. Screen readers still announce the full number.",
          title: "Counts above 999 read 999+ in the sidebar",
        },
      },
      summary:
        "The assistant panel shows each lookup as a step, folds the steps when the answer arrives, warns when it takes longer than usual, and keeps an interrupted answer with a way to try again. In the sidebar, counts above 999 read “999+”.",
      title: "The assistant shows each step and keeps interrupted answers",
    },
    "v0.9.1": {
      changes: {
        "byok-test-before-save": {
          description:
            "In Settings → AI Assistant, “Test and save” tests the URL, key, and models you typed before it saves your Pinar Cloud endpoint, and saves only when at least one capability passes; when none passes, nothing is saved and the previous setup stays in place. “Test connection” tests the saved endpoint again, and only the button you clicked shows the progress.",
          title: "Your own endpoint is tested before it is saved",
        },
        "assistant-slow-models": {
          description:
            "The assistant no longer ends an answer after a fixed 60 seconds: it waits while the model keeps answering and stops after 1 minute without any response, 3 minutes in the same attempt, or 4 minutes in total and offers “Try again”. After an error, “Looking it up…” no longer stays in the conversation. The assistant button in the header is now just the icon, without a background.",
          title: "The assistant waits for a slow model that keeps answering",
        },
      },
      summary:
        "Your own Pinar Cloud endpoint is tested before it is saved, and only the button you clicked shows the progress. The assistant waits for a slow model while it keeps answering, stops showing “Looking it up…” after an error, and the assistant button in the header is now just the icon.",
      title: "Own endpoint tested before saving, and an assistant that waits for slow models",
    },
    "v0.9.0": {
      title: "Your own AI endpoint in Pinar Cloud",
      summary:
        "Pro accounts in Pinar Cloud can register their own AI endpoint, the AI errors of the assistant, the reproduction, and the voice now show the cause with a choice, the legal documents describe that endpoint, with renewed acceptance for Pinar Cloud, and the sidebar count no longer covers the actions button on phones.",
      changes: {
        "own-ai-endpoint": {
          title: "Your own endpoint in Pinar Cloud (Pro)",
          description:
            "In Pinar Cloud, Pro accounts can register their own endpoint in Settings → AI Assistant: an HTTPS base URL, an API key, and optional models for chat, Embeddings, and transcription. A feature is answered by that endpoint, without Pinar Cloud credits, when its capability passes the connection test; a feature whose capability did not pass keeps using Pinar's providers, with credits, with the exception of the pin search of an answer served by that endpoint, which uses the endpoint's vision and Embeddings when they passed, or the text alone when they did not. When the endpoint fails, the assistant and the written reproduction steps show the cause with “Try again” and “Use Pinar credits”, and the extension offers to resend the same voice recording with credits.",
        },
        "own-endpoint-legal-update": {
          title: "Legal documents updated for your own endpoint",
          description:
            "The Privacy Policy, the Terms of Service, and the Service Providers and Subprocessors page now describe your own AI endpoint: you choose and contract its provider, its processing follows the terms between you and that provider, and Pinar only forwards your requests to it. The processing takes place where that provider processes the data, which may be outside Brazil. The provider of that endpoint is not a subprocessor of Pinar. If you use Pinar Cloud, you accept the updated documents again.",
        },
        "sidebar-count-on-phones": {
          title: "The sidebar count no longer covers the actions button on phones",
          description:
            "On phones, the actions button (⋮) of the Inbox and collection rows in the workspace sidebar is always visible, and the session count sat on top of it. The count now sits beside the button, and a long name is cut before it. On larger screens nothing changes.",
        },
      },
    },
    "v0.8.1": {
      title: "Voice and written steps work again in Pinar Cloud",
      summary:
        "Pinar Cloud transcribes voice comments and generates written reproduction steps again.",
      changes: {
        "cloud-voice-restored": {
          title: "Voice transcription and Generate written steps are back",
          description:
            "In version 0.8.0, Pinar Cloud did not offer voice transcription or Generate written steps because of a server fault. Both work again with the same Pinar Cloud credits: voice uses 1 credit for up to 60 seconds and 2 from 61 to 120 seconds, and each generation of written steps uses 1. The local app is unchanged.",
        },
      },
    },
    "v0.8.0": {
      title: "An assistant for your captures",
      summary:
        "A chat in the workspace answers questions about your work and organizes it once you confirm, a capture setting picks the collection for you, every Pinar Cloud AI feature uses credits, and the Privacy Policy, the Terms of Service, and the Service Providers and Subprocessors page were updated, with renewed acceptance for Pinar Cloud.",
      changes: {
        "assistant": {
          title: "Ask the assistant about your captures",
          description: "A new chat in the workspace, in the local app and in Pinar Cloud, answers questions about your projects, collections, sessions, batches, and pins, including what appears in a pin’s screenshot. It also creates, renames, moves, deletes, comments on, concludes, and reopens items, always as a proposal: nothing changes until you confirm, and some actions can be undone from the same card. In the local app it uses the AI you set up in Settings.",
        },
        "automatic-capture-destination": {
          title: "Let Pinar choose the collection for new captures",
          description: "Turn on “Choose the collection automatically” in Settings → Capture and Pinar files each new capture into one of your existing collections. When it is not sure, the capture goes to the Inbox, and captures from the same batch stay together. Sessions filed this way show a mark; moving the session corrects the choice and removes the mark. The option needs AI to be available. While the option stays on without AI available, new captures go to the Inbox; to choose the destination yourself, turn it off.",
        },
        "assistant-credits": {
          title: "Every Pinar Cloud AI feature uses credits",
          description: "In Pinar Cloud, every AI call now happens inside a charged action. The assistant is part of Pro and uses 3 credits per message, and a failed reply gives them back; confirming or undoing a proposal costs nothing. Generating the written reproduction steps now uses 1 credit per generation; a generation that fails gives it back, and without a credit balance the request is refused. With the automatic collection choice, each capture whose collection the AI chooses uses 1 credit, even when the answer is the Inbox; a failed or expired choice gives it back, and without a credit balance the AI is not called and the capture goes to the Inbox. Re-uploading the same capture does not charge again. Indexing no longer runs in the background: pins are indexed only while the assistant answers a message, which its 3 credits already cover, and the automatic choice uses the index that already exists.",
        },
        "legal-update": {
          title: "Updated legal documents",
          description:
            "The Privacy Policy, the Terms of Service, and the Service Providers and Subprocessors page were updated. They now describe the Pinar Cloud AI features that reach the AI providers through the Vercel AI Gateway, your role as controller of the third-party data in your content while Pinar acts as a processor, that the hosted service runs on servers in Germany, and the cookies the service uses: Pinar uses no advertising or analytics cookies. If you use Pinar Cloud, you accept the updated documents again.",
        },
      },
    },
    "v0.7.4": {
      title: "Pinar Cloud shows the right button from the start",
      summary:
        "When you are signed in to Pinar Cloud, the site header no longer shows Sign in before switching to Open app, and the Support Fair Source development card no longer flashes for Pro accounts.",
      changes: {
        "signed-in-header": {
          title: "No Sign in flash once you are signed in",
          description:
            "Pinar Cloud now recognizes your session while it prepares the page, so the header shows Open app from the first moment and the Support Fair Source development card stays hidden for Pro accounts instead of appearing and then disappearing. If your session cannot be checked for a moment, the header waits instead of offering Sign in, and checks again shortly after.",
        },
      },
    },
    "v0.7.3": {
      title: "Updates that install from the menu, and clearer voice with your own AI",
      summary:
        "Choosing an update in the Pinar menu now installs it and reopens Pinar. The local app checks your transcription model and says why voice fails, and the help center covers much more of Pinar.",
      changes: {
        "desktop-updates": {
          title: "Updates install from the Pinar menu",
          description:
            "Choosing the update item in the Pinar menu now installs the downloaded version and reopens Pinar, with the local server restarted on it. Earlier versions closed without updating, so install this version once from the download page; from then on, updates go through the menu. If an update cannot start, Pinar stays open and the menu says so.",
        },
        "local-voice-checks": {
          title: "Voice with your own AI explains what is wrong",
          description:
            "In the local app, Test connection and Save in Settings → AI Assistant now check the transcription model as well as the main model, and say why transcription fails, for example an API key that is not allowed to transcribe audio. Settings still save when only transcription fails, and a voice comment that fails in local mode no longer asks you to connect the extension to Pinar Cloud.",
        },
        "help-center": {
          title: "A more complete help center",
          description:
            "The help center now covers desktop updates, agent session hooks, connecting agents to the local app through MCP, agent API keys, your own AI in the local app, collaborating on collections, moving data between the local app and Pinar Cloud, and the messages shown when a session cannot finish. Several statements that no longer matched Pinar were corrected.",
        },
      },
    },
    "v0.7.2": {
      title: "Pinar Cloud on new hosting",
      summary:
        "Pinar's cloud service now runs on new hosting. Accounts, captures, purchases, and credits stay the same, and there is nothing you need to do.",
      changes: {
        "cloud-hosting": {
          title: "New hosting for the cloud service",
          description:
            "Shared captures, voice transcription, AI suggestions, sign-in emails, and payments now run on new hosting. While the move happens, actions that save data may be unavailable for a few minutes.",
        },
      },
    },
    "v0.7.1": {
      title: "A steadier Pinar tray on Windows",
      summary:
        "The Windows tray starts again after it was closed by force, quits faster, does less work in the background, and replaces itself before its runtime's memory growth can slow the computer down.",
      changes: {
        "tray-reliability": {
          title: "The tray always starts and quits faster",
          description:
            "After the tray was ended from Task Manager, Pinar could refuse to start again until a lock file was deleted by hand; it now recognizes that the old tray is gone. Quitting from the tray menu no longer waits on background timers, and the tray stops rebuilding its menu and re-reading the start-with-Windows setting every two seconds.",
        },
        "tray-memory-guard": {
          title: "Protection against the tray's memory growth",
          description:
            "The desktop runtime under the tray keeps reserving memory even while idle. Until that is fixed upstream, the tray checks its own memory every five minutes and, above 2 GB, quietly replaces itself with a fresh tray. The local server keeps running, so captures and agents are not interrupted.",
        },
      },
    },
    "v0.7.0": {
      title: "Local AI with voice, a path to Pinar Cloud, and a clearer capture destination",
      summary:
        "Pinar Local runs AI through your own OpenAI-compatible endpoint again, now with voice comments. You can carry your local work into Pinar Cloud, pick where captures land from one menu, and see why a sign-in code did not arrive.",
      changes: {
        "local-ai-voice": {
          title: "Local AI and BYOK with voice comments",
          description:
            "Settings → AI in Pinar Local connects a local server or your own OpenAI-compatible provider, with the key kept in the system vault. With a transcription model, the extension records voice comments in local mode and the local server transcribes them, optionally turning the transcript into a comment and acceptance criteria. No Pinar credits are used.",
        },
        "local-to-cloud-import": {
          title: "Move local work to Pinar Cloud",
          description:
            "Settings → Data exports projects, collections, batches, sessions, and screenshots from Pinar Local as one file. In Pinar Cloud, the same section imports it session by session, with progress and a Cancel button. Importing the same file again updates what was already imported instead of duplicating it.",
        },
        "capture-destination-picker": {
          title: "Pick the capture destination in one menu",
          description:
            "The app and the extension options choose where new captures land with a single cascading menu: project first, then collection, with search, icons, and the selected path shown in the field. The choice stays in sync between the extension and the server.",
        },
        "sign-in-delivery-errors": {
          title: "Clear sign-in errors when a code cannot be sent",
          description:
            "When the sign-in email cannot be delivered, Pinar now says so in your language instead of showing that a code was sent. The answer is the same whether or not the address has an account.",
        },
        "windows-desktop": {
          title: "Steadier Pinar on Windows",
          description:
            "The Windows app starts the local server from the tray, honors start with Windows, installs the agent session hooks, and no longer flashes a PowerShell window when it reads the AI key.",
        },
      },
    },
    "v0.6.0": {
      title: "Full MCP management, focused handoff, and a cleaner pin dialog",
      summary:
        "Agents can now manage projects, collections, batches, sessions, pins, and comments through MCP — locally without an account, in the Cloud with scoped keys. By default, finishing a session hands over only the pins that still need work, and the viewer's pin dialog drops its technical tabs.",
      changes: {
        "mcp-crud": {
          title: "Full MCP management for sessions and organization",
          description:
            "Agents can create, read, update, and delete projects, collections, batches, sessions, pins, and pin comments through MCP. Pinar Local offers these operations to agents on the same machine, without an account or key; Pinar Cloud applies the key's permission and scope to every operation.",
        },
        "focused-handoff": {
          title: "Focused handoff, full detail on demand",
          description:
            "By default, when a session finishes, only the pins that still need work enter the compact handoff, with the page context to act on them; the session's full detail stays reachable from the handoff's links. With Prompt you copy the text, with Link only the session link, and with Off nothing is copied. Pin notes and thread comments stay editable, following the same Local and Cloud rules as the viewer.",
        },
        "viewer-technical-tabs-removed": {
          title: "A cleaner pin dialog without the technical tabs",
          description:
            "The viewer's pin dialog no longer offers the Markdown and Structure technical tabs. The pin's context now renders inline in the preview, and the conversation tab opens first, keeping comments, evidence, and edits together.",
        },
      },
    },
    "v0.5.1": {
      title: "Cloud access for agents and clearer pin reviews",
      summary:
        "Pro accounts can give agents scoped Cloud keys and use MCP operations configured by hand. The viewer brings pin conversations and review actions together, with clearer controls for sharing links.",
      changes: {
        "cloud-agent-access": {
          title: "Scoped keys for agent access",
          description:
            "Pinar Cloud Pro accounts can create personal agent keys with a resource scope, permission, and expiration, check their status and last use, and revoke them. Keys with a read-capable permission can access private Markdown and images within their scope. Pinar Local does not issue these keys.",
        },
        "agent-mcp-operations": {
          title: "Pinar Cloud operations through MCP",
          description:
            "A compatible MCP client can use Cloud operations after you manually configure its HTTP endpoint and an Authorization: Bearer header with an agent key. Available tools read scoped project, collection, session, and batch data; organize resources; and explicitly publish or revoke share links when the key has the required account-level permission. OAuth, automatic discovery, deletion, and billing operations are not included.",
        },
        "viewer-sharing-followups": {
          title: "Pin conversations and clearer share controls",
          description:
            "The viewer brings original pin notes, later comments, and agent results into each pin’s conversation. Authorized editors can add comments and conclude or reopen a pin review. Capture thumbnails open in a zoomable view, with clearer pin labels and a privacy reminder when parts of a capture were not checked. Share links can be published, copied, and revoked; bulk revocation targets direct session links without revoking links inherited from a project, collection, or batch.",
        },
      },
    },
    "v0.5.0": {
      title: "Collection reviewers and a calmer workspace",
      summary: "A Pro account can invite reviewers to one collection. Hosted Cloud follows the current offer for each account. The viewer prepares Copy prompt when a session opens, and the workspace list refreshes with less background loading.",
      changes: {
        "cloud-offer-eligibility": {
          title: "Cloud eligibility follows the current offer",
          description: "The local app and a self-hosted server stay free. Hosted Pinar Cloud follows the current offer and that account’s eligibility: a new account may receive a temporary evaluation, and an earlier account may keep the eligibility it already has. There is no single deadline for every account. When the Plans page offers an evaluation, it is 14 days of Pinar Cloud, up to 250 MB, with no credit card. Voice transcription stays a Pro benefit. During an evaluation, storage and AI credit add-ons require Pro.",
        },
        "collection-reviewers": {
          title: "Invite reviewers to one collection",
          description: "A Pro account can invite someone by email to view and review a single collection. The guest signs in and accepts in the app. The owner can revoke access. If the owner’s Pro plan ends, the collection stays listed but review pauses until Pro is active again. The invitation does not cover other collections.",
        },
        "viewer-prompt-ready": {
          title: "Copy prompt is ready when the viewer opens",
          description: "Opening a grouped session prepares Copy prompt in the background. The button shows Preparing prompt… while it loads and Couldn't prepare the prompt if it fails. Copy prompt stays the main action. Open prompt *.md remains in the session menu.",
        },
        "quieter-workspace-refresh": {
          title: "The workspace list refreshes less often",
          description: "The session list checks for outside changes about every 30 seconds instead of every few seconds. Returning to the tab, or creating, moving, deleting, or sharing, refreshes batches and share links right away. Sessions that are already shared stay marked between those refreshes.",
        },
      },
    },
    "v0.4.7": {
      title: "Cloud sign-in in extension settings",
      summary: "The extension signs in to Pinar Cloud with an email code from an existing website account. Its settings are now grouped into Preferences and Capture.",
      changes: {
        "extension-cloud-account-settings": {
          title: "Email sign-in and clearer settings",
          description: "Create an account on pinar.dev first, then request an email code in the extension's Remote Server settings. The website handles legal acceptance, while the extension groups storage, language and theme under Preferences and agent handoff and privacy under Capture.",
        },
      },
    },
    "v0.4.6": {
      title: "Clearer sign-in and Pro access",
      summary: "Email verification has a simpler legal notice. Accounts granted Pro receive their standard plan limits.",
      changes: {
        "sign-in-and-complimentary-pro": {
          title: "Email verification and Pro entitlements",
          description: "The sign-in notice omits the legal document version, and the email change action is outlined. Complimentary Pro accounts receive the standard Pro storage and AI credit quotas.",
        },
      },
    },
    "v0.4.5": {
      title: "Clearer footer and account menu",
      summary: "The home page footer follows its content. The account menu shows plan and billing actions only when they are available.",
      changes: {
        "landing-footer-and-account-menu": {
          title: "Less empty space on the home page",
          description: "The support card and footer appear just after the content. Free accounts without a Stripe customer can open plans, while accounts without billing no longer show an unavailable billing link.",
        },
      },
    },
    "v0.4.4": {
      title: "Email accounts and annual plans",
      summary: "Pinar Cloud Free now starts with email sign-in. Pro has one annual price, with clearer retention, storage, and add-ons.",
      changes: {
        "email-first-cloud": {
          title: "Email sign-in for Cloud",
          description: "Create a Free account or sign in with a six-digit code sent by email. Disposable email domains are blocked, custom domains are accepted, and the extension no longer generates temporary sign-in codes.",
        },
        "annual-only-pricing": {
          title: "One annual Pro plan",
          description: "New Pro subscriptions cost R$99 per year in Brazil or US$29 per year elsewhere. Existing subscriptions keep their current price. Free Cloud retention is 30 days; Pro includes 2 GB and 500 initial AI credits. Monthly and Founder offers are retired, and the pricing page keeps its legal notes in the footer.",
        },
      },
    },
    "v0.4.3": {
      title: "Version without a place label",
      summary: "Settings shows the version number only. The address already says whether you are on the cloud or on this computer.",
      changes: {
        "version-without-runtime-badge": {
          title: "The Cloud label next to the version is gone",
          description: "About no longer repeats Cloud or Local beside the version. The site address already shows which one you are using.",
        },
      },
    },
    "v0.4.2": {
      title: "The extension stays signed in",
      summary:
        "The browser extension no longer shows Unauthorized when this browser also has a Pinar website session.",
      changes: {
        "extension-session-isolation": {
          title: "Extension sign-in stands on its own",
          description:
            "Remote storage uses the extension’s own credential. A website session is used only when the extension did not send one, so an older site login cannot block the extension.",
        },
      },
    },
    "v0.4.1": {
      title: "Sustainable AI credits and right-sized storage",
      summary:
        "Pro now starts with a one-time balance of 500 Pinar Cloud AI credits and 2 GB of cloud storage. Add-ons are smaller, clearer, and keep their 12-month validity without monthly credit replenishment.",
      changes: {
        "sustainable-ai-credits": {
          title: "500 initial Pinar Cloud AI credits",
          description:
            "A first Pro subscription grants 500 Pinar Cloud AI credits once. Voice transcription uses one credit through 60 seconds and two credits from 61 through 120 seconds; additional credits come in 500-credit packs valid for 12 months.",
        },
        "right-sized-storage": {
          title: "2 GB in Pro, with 1 GB and 5 GB add-ons",
          description:
            "Pro includes 2 GB of cloud storage. The purchasable storage packs are now 1 GB and 5 GB, both stackable and valid for 12 months, while previously purchased 5 GB and 20 GB grants remain honored.",
        },
        "storage-expiry-protection": {
          title: "A clear path after storage expires",
          description:
            "If usage exceeds the remaining quota, new uploads pause when storage expires. Existing overage receives 30 days of grace and remains recoverable through day 90 before it becomes eligible for a separately audited cleanup process.",
        },
      },
    },
    "v0.4.0": {
      title: "Continuous capture, unified review, and AI on each pin",
      summary:
        "A capture session now follows you across pages and saves every screenshot and pin as one record. Review is unified in the viewer, the Founder offer is retired, and element pins gain structure, technical evidence, and AI actions.",
      changes: {
        "continuous-capture-session": {
          title: "One continuous session across pages",
          description:
            "Pin on one page, continue browsing, and finish once. Pinar captures each pin before you navigate away, preserves numbering across pages, and saves the complete journey as one session without batch slots.",
        },
        "unified-session-review": {
          title: "Review every screen and pin together",
          description:
            "Multi-page sessions open in one pan-and-zoom viewer with every annotation in the side panel. Tab reviews the active capture, Esc hides the toolbar, and saved sessions stay in the viewer instead of reopening on the original page.",
        },
        "founder-retired": {
          title: "Founder offer retired",
          description:
            "New purchases now offer Free and Pro only. Because no Founder subscriptions exist, the migration removes the offer and stops for explicit handling if it encounters any unexpected Founder account, purchase, grant, capture, or active reservation.",
        },
        "element-structure": {
          title: "Structure on every element pin",
          description:
            "Each element pin stores its HTML tree, non-default computed styles, fonts, icons, and surrounding elements. The viewer shows it under Structure, and it travels in the pinar-visual-context block.",
        },
        "technical-evidence": {
          title: "Technical evidence",
          description:
            "Console errors, failed requests, and the environment observed while you pinned are listed with the pin, graded After interaction or Same page. Nothing is inferred and no Pinar Cloud credit is spent.",
        },
        "pin-diagnosis": {
          title: "Diagnose a pin in Pinar Cloud (3 credits)",
          description:
            "AI explains the probable cause of the pin from its structure and proposes a CSS fix with a confidence level. Accept, edit, or discard it; only accepted diagnoses stay with the pin.",
        },
        "save-as-component": {
          title: "Save a pin as a component in Pinar Cloud (10 credits)",
          description:
            "Turn a captured element into HTML + CSS, React + Tailwind, or Preact + htm, with files, dependencies, fidelity notes, a preview, ZIP download, and StackBlitz.",
        },
        "step-recording": {
          title: "Record and organize reproduction steps",
          description:
            "Press G on the page to record clicks, typing, scrolling, and navigation. Reopen Pinar, pin, and copy to attach the timeline; G again discards it. The viewer can turn the recording into concise written steps for your local agent.",
        },
        "collection-design-system": {
          title: "Design system of a collection in Pinar Cloud (15 credits)",
          description:
            "Extract the shared colors, typography, spacing, radii, and shadows from a collection’s pins. Export as CSS variables, a Tailwind theme, W3C tokens, or DESIGN.md.",
        },
        "windows-tray-icon": {
          title: "Crisp Windows tray icon",
          description:
            "The notification-area icon is rendered at the size the display scale requests, so it is no longer blurred at 125%, 150%, or 200%.",
        },
      },
    },
    "v0.3.6": {
      title: "Tray update check is visible",
      summary:
        "The menu-bar app shows Checking for Updates, You're updated, or Update check failed, each with a 10-second countdown back to Check for Updates.",
      changes: {
        "tray-update-status": {
          title: "Update check status in the tray",
          description:
            "Check for Updates shows Checking for Updates while it runs. If you are current, it says You're updated (10s). If the check fails, it says Update check failed (10s). Both count down and return to Check for Updates. Clicking during the countdown checks again.",
        },
      },
    },
    "v0.3.5": {
      title: "Account tab, Founder-only one-time plan, faster capture copy",
      summary:
        "The extension Account tab is a one-line code strip. The one-time plan is only Founder. Capture copies comments as soon as they are ready, and Alt+Enter works like Ctrl+Enter.",
      changes: {
        "account-tab-options": {
          title: "Account tab code strip",
          description:
            "Free installations generate a temporary code in one row of icons, with a countdown under the field. Paid accounts show email and plan; Sign out is outline; Manage billing is only on Pro.",
        },
        "lifetime-folded-into-founder": {
          title: "Lifetime is Founder",
          description:
            "The one-time plan is only Pinar Founder. Checkout still accepts the old lifetime_founder metadata. There is no Lifetime label, env, or Stripe Price alias.",
        },
        "capture-copy-sooner": {
          title: "Copy before the screenshot is stored",
          description:
            "Ctrl+Enter, Command+Enter, or Alt+Enter copies comments and locators first, while the helper is still saving the screenshot. Progress no longer sits at 80% after the paste is already ready.",
        },
      },
    },
    "v0.3.4": {
      title: "Policies accepted by continuing",
      summary:
        "Paying on Plans or verifying an account code accepts the current Terms, Privacy Policy, and Acceptable Use. There is no extra dialog.",
      changes: {
        "checkout-policy-acceptance": {
          title: "Pay to accept",
          description:
            "Starting a paid checkout on Plans records the current Terms, Privacy Policy, and Acceptable Use. The extra review dialog is gone.",
        },
        "sign-in-policy-acceptance": {
          title: "Sign in to accept",
          description:
            "Verifying an account email code records the same current policies. The extra accept step is gone. Remote Free still accepts in extension options.",
        },
      },
    },
    "v0.3.3": {
      title: "Local account menu and Free without AI",
      summary:
        "The local workspace uses the same account popover as Free. Homepage lives in that menu, and Free no longer includes AI credits or summaries.",
      changes: {
        "local-account-menu": {
          title: "Local account menu",
          description:
            "The local workspace footer now opens the same account popover as Free. Homepage is inside the menu. Sign out is hidden on local, because there is no cloud session to leave.",
        },
        "free-without-ai": {
          title: "Free has no AI",
          description:
            "Free no longer grants AI credits or shows AI summary. Summaries stay on Pro, Founder, and Lifetime. Plans and help copy match that limit.",
        },
      },
    },
    "v0.3.2": {
      title: "Complete Windows installer",
      summary:
        "The Windows download is now the full Setup zip. Extract it and run Pinar-Setup.exe next to the .installer folder.",
      changes: {
        "windows-setup-zip": {
          title: "Complete Windows Setup zip",
          description:
            "GitHub Releases now publish win-x64-Pinar-Setup.zip, with Pinar-Setup.exe and the .installer payload together. The 1.2 MB stub exe is no longer listed, because it cannot install on its own.",
        },
        "windows-help-links": {
          title: "Windows install links",
          description:
            "Help and Options download the zip. After extracting, keep the .installer folder beside Pinar-Setup.exe, then continue past SmartScreen if Windows shows it.",
        },
      },
    },
    "v0.3.1": {
      title: "Windows app and unique help covers",
      summary:
        "Run Pinar from the Windows notification area, download the Setup installer, and open help articles that each have their own cover.",
      changes: {
        "windows-desktop-app": {
          title: "Windows desktop app",
          description:
            "Pinar now ships a Windows tray application. Download win-x64-Pinar-Setup.exe, run the installer, and start the local helper from the notification area — the same local capture flow as on macOS.",
        },
        "unique-help-covers": {
          title: "Unique help covers",
          description:
            "Each of the 27 help articles now has its own cover image, so guides such as install, first capture, shortcuts, and billing no longer share a screenshot.",
        },
        "windows-first-run-help": {
          title: "Windows first-run help",
          description:
            "The install guide now tells Windows users how to continue past the first-run SmartScreen block: open “More info”, then choose “Run anyway”.",
        },
      },
    },
    "v0.3.0": {
      title: "A clearer workspace and capture flow",
      summary:
        "Organize growing collections, tune Pinar from one settings area, and review every capture with clearer visual feedback and help.",
      changes: {
        "workspace-organization": {
          title: "Workspace organization",
          description:
            "Nested collections now scale to larger libraries with clearer hierarchy, resizable navigation, compact controls, and collection context in the all-items view.",
        },
        "global-settings": {
          title: "Global settings",
          description:
            "A dedicated settings area brings general, capture, privacy, interface, theme, and copy-detail preferences together in a consistent experience.",
        },
        "capture-feedback": {
          title: "Clearer capture feedback",
          description:
            "Selection dimensions, focused pin comments, image previews, hidden-region handling, and save progress now provide a smoother and more predictable capture flow.",
        },
        "help-center": {
          title: "Improved help center",
          description:
            "Installation and first-capture guides are shorter and clearer, screenshots open in a zoomable preview, and long articles highlight the section currently in view.",
        },
      },
    },
    "v0.2.0": {
      title: "Capture batches and synced preferences",
      summary:
        "Group captures across pages into one prompt, keep every preference on the server, and use Pinar in seven languages end to end.",
      changes: {
        "capture-batches": {
          title: "Capture batches",
          description:
            "Press Alt+Shift+B to group the next captures; press again to finish and copy them as one prompt. Batches live in a folder in the sidebar, and Alt+Shift+X or the icon menu closes one without copying.",
        },
        "server-preferences": {
          title: "Preferences on the server",
          description:
            "Capture destination, batch copy, handoff shape, hidden URL keys and language live on the server and stay in sync with the extension. Settings gained Capture, Handoff and Privacy sections.",
        },
        "localized-everywhere": {
          title: "Seven languages everywhere",
          description:
            "The toolbar, the icon menu and the prompt handed to the agent follow the language you chose, alongside the workspace and Options.",
        },
        "progress-toolbar": {
          title: "Progress in the toolbar",
          description:
            "Cmd+Enter turns the toolbar into a progress bar - saving, done, or the error - and the screenshot shutter is now two frames. Finishing a batch reports its outcome as a notification.",
        },
        "about-and-versioning": {
          title: "About and one version",
          description:
            "Settings > About shows what Pinar is, its version and release notes. One product version drives the app, the site and the tags, and production builds come only from a release tag.",
        },
      },
    },
    "v0.1.5": {
      title: "Reliable launch at login",
      summary:
        "Pinar.app now preserves the existing macOS login configuration without needlessly reloading the agent.",
      changes: {
        "idempotent-login-setup": {
          title: "Idempotent login setup",
          description:
            "The tray checks whether its LaunchAgent already exists before configuring it, avoiding a second RunAtLoad launch.",
        },
        "preference-preserved": {
          title: "Preference preserved",
          description:
            "The saved Start at Login preference remains intact without unload/reload churn during normal startup.",
        },
      },
    },
    "v0.1.4": {
      title: "Serialized macOS tray startup",
      summary:
        "Concurrent agent hooks can no longer create duplicate Pinar.app instances or ghost Dock tiles.",
      changes: {
        "single-app-instance": {
          title: "Single app instance",
          description:
            "An atomic PID lock lets the running tray keep ownership while a duplicate launch exits cleanly.",
        },
        "coordinated-hooks": {
          title: "Coordinated hooks",
          description:
            "Session hooks and the installer now serialize tray startup and wait for readiness instead of racing one another.",
        },
      },
    },
    "v0.1.3": {
      title: "Sharper account and iframe capture flows",
      summary:
        "Account management, iframe targeting, upload deduplication, public navigation, and tray launch protection were polished together.",
      changes: {
        "nested-iframe-locators": {
          title: "Nested iframe locators",
          description:
            "Captured DOM paths now preserve each frame boundary, allowing pins inside nested iframes to be located more precisely.",
        },
        "single-flight-uploads": {
          title: "Single-flight uploads",
          description:
            "Repeated capture requests share one in-flight upload, preventing duplicate sessions and upload races.",
        },
        "account-clarity": {
          title: "Account clarity",
          description:
            "The extension account screen now makes plan, storage, billing, and legal-consent state easier to understand and manage.",
        },
        "duplicate-launch-guard": {
          title: "Duplicate launch guard",
          description:
            "Agent session hooks detect an already-running macOS tray before attempting to open another instance.",
        },
      },
    },
    "v0.1.2": {
      title: "Pinar.app for macOS",
      summary:
        "The local Pinar experience moved into a native menu-bar app with an embedded helper, login control, and GitHub-based updates.",
      changes: {
        "native-menu-bar-app": {
          title: "Native menu-bar app",
          description:
            "Open the workspace, start or stop the local server, inspect its active port, and control Start at Login from Pinar.app.",
        },
        "bundled-local-helper": {
          title: "Bundled local helper",
          description:
            "The app creates the local Pinar directory, runs the helper, and registers supported AI-agent hooks without a separate daemon install.",
        },
        "automatic-updates": {
          title: "Automatic updates",
          description:
            "The app checks signed artifacts published through GitHub Releases and refuses accidental downgrades.",
        },
        "unified-macos-installer": {
          title: "Unified macOS installer",
          description:
            "The public installer now downloads, installs, and launches Pinar.app as the supported local product on macOS.",
        },
      },
    },
    "v0.1.1": {
      title: "Visual capture, cloud workspace, and Founder",
      summary:
        "The first tagged product release connected browser annotations to local and cloud workspaces, AI-agent handoffs, sharing, plans, and privacy controls.",
      changes: {
        "element-and-area-capture": {
          title: "Element and area capture",
          description:
            "Pin one or many DOM elements or freeform areas, write comments, capture screenshots, and copy a structured bundle from Chrome.",
        },
        "local-helper-and-agent-hooks": {
          title: "Local helper and agent hooks",
          description:
            "A loopback helper stores screenshots and history, while installed session hooks keep supported coding agents ready to receive Pinar context.",
        },
        "cloud-workspace-and-sharing": {
          title: "Cloud workspace and sharing",
          description:
            "Passwordless accounts, projects, nested collections, capture viewers, and unlisted session, project, and collection links arrived together.",
        },
        "plans-ai-and-storage": {
          title: "Plans, AI, and storage",
          description:
            "Free, Pro, and limited Founder access introduced cloud retention, storage quotas, AI summaries, subscriptions, and optional credit or storage packs.",
        },
        "privacy-and-legal-controls": {
          title: "Privacy and legal controls",
          description:
            "Sensitive-field redaction, manual masks, versioned consent, and published service policies established the cloud safety boundary.",
        },
      },
    },
  },
} satisfies ReleaseLocale;

export default locale;
