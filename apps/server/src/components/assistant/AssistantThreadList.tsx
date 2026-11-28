import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Skeleton,
  cn,
} from "@pinar/ui";
import type { Translate } from "@/lib/i18n";
import { formatSessionDate } from "@/lib/session-date";
import IconArrowLeft from "~icons/lucide/arrow-left";
import IconTrash from "~icons/lucide/trash-2";
import type { AssistantThread } from "./assistant-client";

export interface AssistantThreadListProps {
  activeThreadId: string | null;
  language: string;
  t: Translate;
  /** null = the list has not been loaded yet. */
  threads: readonly AssistantThread[] | null;
  /** The last list fetch failed: the error note + retry replace the loading skeleton. */
  threadsError?: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  /** Folds the history view back to the conversation (no fetch, no switch). */
  onBack?: () => void;
  /** Refetches the list only; never sends a chat turn. */
  onRetry?: () => void;
}

// (41b) The conversations view, exclusive to the panel body: the open
// conversation is marked, Esc goes back to the conversation without closing
// the panel, and the conversation itself stays mounted (hidden) underneath.
export function AssistantThreadList({
  activeThreadId,
  language,
  onBack,
  onDelete,
  onOpen,
  onRetry,
  t,
  threads,
  threadsError = false,
}: AssistantThreadListProps) {
  const [deleteId, setDeleteId] = useState<string | null>(null);

  return (
    <section
      aria-label={t("assistant.history")}
      className="flex min-h-0 flex-1 flex-col"
      onKeyDown={(event) => {
        // React also bubbles keys from the portaled confirmation. Keep Esc
        // local while it is open, including before its autofocus settles.
        if (event.key !== "Escape" || deleteId === null) return;
        event.preventDefault();
        event.stopPropagation();
        setDeleteId(null);
      }}
    >
      <header className="flex shrink-0 items-center gap-1 px-2 py-1.5">
        <Button size="sm" type="button" variant="ghost" onClick={() => onBack?.()}>
          <IconArrowLeft aria-hidden="true" className="size-4" />
          {t("assistant.back")}
        </Button>
      </header>

      {threadsError ? (
        <div className="flex flex-col items-start gap-2 px-4 py-2">
          <p className="text-sm text-muted-foreground">{t("assistant.errorNetwork")}</p>
          <Button size="sm" type="button" variant="outline" onClick={() => onRetry?.()}>
            {t("assistant.retry")}
          </Button>
        </div>
      ) : threads === null ? (
        // Rows at the height of one conversation row (title `text-sm` + date
        // `text-xs`, `px-2 py-1.5`); the text goes to the screen reader only.
        <div aria-busy="true" className="flex flex-col gap-1 p-2" role="status">
          <span className="sr-only">{t("common.loading")}</span>
          {["w-3/4", "w-2/3", "w-1/2"].map((width) => (
            <div className="flex flex-col px-2 py-1.5" key={width}>
              <div className="flex h-5 items-center">
                <Skeleton className={cn("h-3.5", width)} />
              </div>
              <div className="flex h-4 items-center">
                <Skeleton className="h-3 w-1/4" />
              </div>
            </div>
          ))}
        </div>
      ) : threads.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">
          {t("assistant.noThreads")}
        </p>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-1">
          {threads.map((thread) => {
            const current = thread.id === activeThreadId;
            return (
              <li
                className={cn(
                  "flex min-w-0 items-center rounded-md hover:bg-muted focus-within:bg-muted",
                  current && "bg-muted",
                )}
                data-testid="assistant-thread-row"
                key={thread.id}
              >
                <button
                  aria-current={current ? "true" : undefined}
                  className="min-w-0 flex-1 px-2 py-1.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  type="button"
                  onClick={() => onOpen(thread.id)}
                >
                  <span className="block truncate font-medium">{thread.title}</span>
                  <time className="block truncate text-xs text-muted-foreground" dateTime={thread.updatedAt}>
                    {formatSessionDate({ createdAt: thread.updatedAt }, language)}
                  </time>
                </button>
                {/* Its own hover surface (`bg-input`): darker than the muted
                    row in light, lighter in dark, so it reads over the row's
                    hover and active background. */}
                <Button
                  aria-label={t("assistant.deleteThread")}
                  className="mr-1 shrink-0 hover:bg-input dark:hover:bg-input"
                  data-testid="assistant-thread-delete"
                  size="icon-xs"
                  title={t("assistant.deleteThread")}
                  type="button"
                  variant="ghost"
                  onClick={() => setDeleteId(thread.id)}
                >
                  <IconTrash aria-hidden="true" className="size-3.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <AlertDialog open={deleteId !== null} onOpenChange={(open) => { if (!open) setDeleteId(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("assistant.deleteThread")}</AlertDialogTitle>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(event) => {
                // Keep the dialog state in this component: close it, then let
                // the panel run the delete (it refreshes on failure).
                event.preventDefault();
                const id = deleteId;
                setDeleteId(null);
                if (id) onDelete(id);
              }}
            >
              {t("assistant.deleteThread")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
