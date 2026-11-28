import { Checkbox, ToggleGroup, ToggleGroupItem } from "@pinar/ui";
import { AGENT_SCOPES, CONTENT_READ_SCOPES, CONTENT_WRITE_SCOPES, normalizeAgentScopes, type AgentScope } from "@/lib/agent-scopes";
import { useServerI18n, type ServerMessageKey } from "@/lib/i18n";

export type AgentKeyPreset = "read" | "manage" | "full" | "custom";

interface ScopeRow {
  label: ServerMessageKey;
  read: AgentScope;
  write: AgentScope;
}

interface AgentKeyScopesProps {
  disabled: boolean;
  preset: AgentKeyPreset;
  resourceLimited: boolean;
  scopes: AgentScope[];
  onChange: (preset: AgentKeyPreset, scopes: AgentScope[]) => void;
}

interface AgentKeyPresetOption {
  id: AgentKeyPreset;
  label: ServerMessageKey;
  scopes: AgentScope[];
}

const rows: ScopeRow[] = [
  { label: "settings.apiKeyResourceProjects", read: "projects:read", write: "projects:write" },
  { label: "settings.apiKeyResourceCollections", read: "collections:read", write: "collections:write" },
  { label: "settings.apiKeyResourceBatches", read: "batches:read", write: "batches:write" },
  { label: "settings.apiKeyResourceSessions", read: "sessions:read", write: "sessions:write" },
  { label: "settings.apiKeyResourcePins", read: "pins:read", write: "pins:write" },
  { label: "settings.apiKeyResourceComments", read: "comments:read", write: "comments:write" },
  { label: "settings.apiKeyResourceShares", read: "shares:read", write: "shares:write" },
  { label: "settings.apiKeyResourceCollaborators", read: "collaborators:read", write: "collaborators:write" },
  { label: "settings.apiKeyResourcePreferences", read: "preferences:read", write: "preferences:write" },
  { label: "settings.apiKeyResourceApiKeys", read: "api_keys:read", write: "api_keys:write" },
];

export const agentKeyPresets: AgentKeyPresetOption[] = [
  { id: "read", label: "settings.apiKeyPresetRead", scopes: [...CONTENT_READ_SCOPES] },
  { id: "manage", label: "settings.apiKeyPresetManage", scopes: normalizeAgentScopes([...CONTENT_READ_SCOPES, ...CONTENT_WRITE_SCOPES]) },
  { id: "full", label: "settings.apiKeyPresetFull", scopes: AGENT_SCOPES.filter((scope) => scope !== "api_keys:write") },
  { id: "custom", label: "settings.apiKeyPresetCustom", scopes: [] },
];

export function AgentKeyScopes({ disabled, preset, resourceLimited, scopes, onChange }: AgentKeyScopesProps) {
  const { t } = useServerI18n();
  const visibleRows = resourceLimited ? rows.filter((row) => CONTENT_READ_SCOPES.includes(row.read)) : rows;

  function toggleScope(row: ScopeRow, write: boolean, checked: boolean) {
    const next = new Set(scopes);
    const scope = write ? row.write : row.read;
    if (checked) {
      next.add(scope);
      if (write) next.add(row.read);
    } else {
      next.delete(scope);
      if (!write) next.delete(row.write);
    }
    onChange("custom", normalizeAgentScopes([...next]));
  }

  return (
    <fieldset className="flex min-w-0 flex-col gap-3" disabled={disabled}>
      <legend className="mb-2 text-sm font-medium">{t("settings.apiKeyScopes")}</legend>
      <ToggleGroup
        aria-label={t("settings.apiKeyScopes")}
        className="max-w-full flex-wrap"
        disabled={disabled}
        value={[preset]}
        variant="outline"
        onValueChange={(values) => {
          const selected = agentKeyPresets.find((item) => item.id === values[0]);
          if (selected && (!resourceLimited || selected.id === "read")) {
            onChange(selected.id, selected.id === "custom" ? scopes : [...selected.scopes]);
          }
        }}
      >
        {agentKeyPresets.map((item) => (
          <ToggleGroupItem disabled={disabled || (resourceLimited && item.id !== "read")} key={item.id} type="button" value={item.id}>{t(item.label)}</ToggleGroupItem>
        ))}
      </ToggleGroup>
      {resourceLimited ? <p className="text-xs text-muted-foreground">{t("settings.apiKeyResourceReadOnly")}</p> : null}
      {preset === "custom" || resourceLimited ? (
        <table className="w-full text-sm">
          <thead><tr>
            <th className="py-2 text-left font-medium" scope="col">{t("settings.agentAccessResource")}</th>
            <th className="px-2 py-2 font-medium" scope="col">{t("settings.apiKeyRead")}</th>
            {!resourceLimited ? <th className="px-2 py-2 font-medium" scope="col">{t("settings.apiKeyWrite")}</th> : null}
          </tr></thead>
          <tbody>{visibleRows.map((row) => (
            <tr className="border-t" key={row.read}>
              <th className="py-2 text-left font-normal" scope="row">{t(row.label)}</th>
              <td className="px-2 py-2"><Checkbox
                aria-label={`${t(row.label)}: ${t("settings.apiKeyRead")}`}
                checked={scopes.includes(row.read)}
                className="mx-auto"
                disabled={disabled || resourceLimited}
                onCheckedChange={(checked) => toggleScope(row, false, checked)}
              /></td>
              {!resourceLimited ? <td className="px-2 py-2"><Checkbox
                aria-describedby={row.write === "api_keys:write" ? "api-key-delegation-warning" : undefined}
                aria-label={`${t(row.label)}: ${t("settings.apiKeyWrite")}`}
                checked={scopes.includes(row.write)}
                className="mx-auto"
                disabled={disabled}
                onCheckedChange={(checked) => toggleScope(row, true, checked)}
              /></td> : null}
            </tr>
          ))}</tbody>
        </table>
      ) : null}
      {preset === "custom" && !resourceLimited ? <p className="text-xs text-muted-foreground" id="api-key-delegation-warning">{t("settings.apiKeyDelegationWarning")}</p> : null}
      {scopes.length === 0 ? <p className="text-xs text-destructive">{t("settings.apiKeySelectScope")}</p> : null}
    </fieldset>
  );
}
