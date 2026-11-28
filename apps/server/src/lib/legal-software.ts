import eulaMarkdown from "../../../../EULA.md?raw";
import legacyLicenseTextRaw from "../../../../licenses/legacy-license.txt?raw";

export type EulaLanguage = "en" | "pt";

// The exact LICENSE bytes archived at licenses/legacy-license.txt, taken from
// this commit. The hash is the known prior value; deployed code never invokes
// git to verify it.
export const LEGACY_LICENSE_SOURCE_COMMIT = "f526b792721c5a83ac4b27cca3c76b6706645a16";
export const LEGACY_LICENSE_SHA256 = "ce83b907929cdc9f738e2143a171d1542e8e47c7ac158b3d11adebf5dfe1caff";

// The canonical EULA.md keeps one shared version header, then a `## English`
// section and a `## Português` section. Each language's legal document is
// exactly its own section: no duplicated text, no mixed-language contact.
const ENGLISH_SECTION_HEADER = "## English";
const PORTUGUESE_SECTION_HEADER = "## Português";

function eulaSection(source: string, language: EulaLanguage): string {
  const lines = source.split("\n");
  const englishIndex = lines.findIndex((line) => line === ENGLISH_SECTION_HEADER);
  const portugueseIndex = lines.findIndex((line) => line === PORTUGUESE_SECTION_HEADER);
  if (englishIndex === -1 || portugueseIndex === -1 || englishIndex > portugueseIndex) {
    throw new Error(`EULA.md must contain one ${ENGLISH_SECTION_HEADER} section and one ${PORTUGUESE_SECTION_HEADER} section`);
  }
  const start = language === "en" ? englishIndex : portugueseIndex;
  const end = language === "en" ? portugueseIndex : lines.length;
  return lines.slice(start, end).join("\n").trimEnd();
}

/**
 * Body of the canonical Pinar Software License for one language, selected from
 * the single-source EULA.md at the repository root.
 */
export function eulaBody(language: EulaLanguage): string {
  return eulaSection(eulaMarkdown, language);
}

/**
 * The archived previous repository license, byte-for-byte from
 * licenses/legacy-license.txt (no preface, translation, or modification).
 */
export function legacyLicenseText(): string {
  return legacyLicenseTextRaw;
}
