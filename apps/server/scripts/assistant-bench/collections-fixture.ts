// A separate, deterministic fixture for the collections case (f4/c01).
//
// The f3 fixture is left untouched: this one adds two projects and forty
// sessions to it, so the case has at least sixty sessions in three projects.
// Pin comments cluster around five themes; a script can find the clusters
// through the same read tools the other profiles use. Reads follow the field
// names and pagination of fixtures.ts; writes stay out of this fixture (code
// mode records them as proposals in the write buffer).

import {
  FIXTURE,
  opaqueId,
  respond as respondBase,
  type FixtureCollection,
  type FixturePin,
  type FixtureProject,
  type FixtureSession,
} from "./fixtures";

export const COLLECTIONS_THEMES = [
  { label: "Acessibilidade", terms: ["contraste", "leitura de tela", "foco do teclado"] },
  { label: "Checkout", terms: ["checkout", "pagamento", "frete"] },
  { label: "Relatórios", terms: ["relatório", "métricas", "gráfico"] },
  { label: "Onboarding", terms: ["onboarding", "boas-vindas", "primeiro acesso"] },
  { label: "Performance", terms: ["carregamento", "lento", "tempo de resposta"] },
] as const;

interface MultiFixture {
  collections: FixtureCollection[];
  projects: FixtureProject[];
  sessions: FixtureSession[];
}

function project(id: string, name: string, position: number): FixtureProject {
  return {
    createdAt: `2026-09-0${position + 1}T10:00:00.000Z`,
    icon: "folder",
    id,
    isProtected: false,
    name,
    ownerId: FIXTURE.project.ownerId,
    position,
    updatedAt: `2026-09-2${position}T10:00:00.000Z`,
  };
}

function collection(id: string, name: string, projectId: string, position: number): FixtureCollection {
  return {
    createdAt: "2026-09-01T10:00:00.000Z",
    id,
    isProtected: false,
    name,
    ownerId: FIXTURE.project.ownerId,
    parentId: null,
    position,
    projectId,
    updatedAt: "2026-09-20T10:00:00.000Z",
  };
}

function buildFixture(): MultiFixture {
  const studioId = opaqueId("bench:collections:project:studio");
  const labsId = opaqueId("bench:collections:project:labs");
  const projects = [
    FIXTURE.project,
    project(studioId, "Estúdio", 1),
    project(labsId, "Laboratório", 2),
  ];
  const extraCollections = [
    collection(opaqueId("bench:collections:col:studio-design"), "Design do Estúdio", studioId, 0),
    collection(opaqueId("bench:collections:col:studio-produto"), "Produto do Estúdio", studioId, 1),
    collection(opaqueId("bench:collections:col:labs-experimentos"), "Experimentos", labsId, 0),
    collection(opaqueId("bench:collections:col:labs-infra"), "Infraestrutura", labsId, 1),
  ];
  const collections = [...FIXTURE.collections, ...extraCollections];
  const byProject = new Map<string, FixtureCollection[]>();
  for (const item of collections) {
    const list = byProject.get(item.projectId) ?? [];
    list.push(item);
    byProject.set(item.projectId, list);
  }

  const sessions: FixtureSession[] = [...FIXTURE.sessions];
  for (let index = 0; index < 40; index++) {
    const theme = COLLECTIONS_THEMES[index % COLLECTIONS_THEMES.length];
    const owner = projects[1 + (index % 2)];
    const options = (byProject.get(owner.id) ?? []).filter((item) => item.projectId === owner.id);
    const target = options[Math.floor(index / 2) % options.length];
    const slug = theme.label.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z]+/g, "-");
    const pins: FixturePin[] = theme.terms.slice(0, 2).map((term, pinIndex) => ({
      comment: `${theme.label}: ${term} aparece em ${owner.name} (captura ${index + 1}).`,
      domPath: null,
      number: pinIndex + 1,
      pinId: opaqueId(`bench:collections:pin:${index}:${pinIndex}`),
      reviewStatus: "open",
      selector: null,
    }));
    sessions.push({
      batchId: null,
      collectionId: target.id,
      comments: [],
      createdAt: `2026-09-${String((index % 27) + 1).padStart(2, "0")}T${String(8 + (index % 10)).padStart(2, "0")}:00:00.000Z`,
      id: opaqueId(`bench:collections:session:${index}`),
      page: {
        title: `${theme.label} — ${owner.name} ${index + 1}`,
        url: `https://exemplo.test/${slug}/${index + 1}`,
      },
      pins,
      position: index,
    });
  }
  return { collections, projects, sessions };
}

export const COLLECTIONS_FIXTURE = buildFixture();

function requireText(args: Record<string, unknown>, name: string): string {
  const value = args[name];
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${name} is required`);
  return value.trim();
}

function requireLimit(args: Record<string, unknown>): number {
  const value = args.limit;
  if (value === undefined) return 50;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 50) {
    throw new Error("limit must be an integer between 1 and 50");
  }
  return value;
}

function requireOffset(args: Record<string, unknown>): number {
  const value = args.offset;
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10_000) {
    throw new Error("offset must be an integer between 0 and 10000");
  }
  return value;
}

function summary(session: FixtureSession) {
  return {
    batchId: session.batchId ?? null,
    collectionId: session.collectionId,
    createdAt: session.createdAt,
    id: session.id,
    pinCount: session.pins.length,
    title: session.page.title,
    url: session.page.url,
  };
}

function pinView(pin: FixturePin) {
  return {
    comment: pin.comment,
    id: pin.pinId,
    location: null,
    locator: { cssSelector: pin.selector, domPath: pin.domPath, innerText: null },
    number: pin.number,
    reviewStatus: pin.reviewStatus,
  };
}

function terms(text: string): Set<string> {
  return new Set(
    text
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((term) => term !== ""),
  );
}

function search(args: Record<string, unknown>) {
  const query = typeof args.query === "string" ? args.query.trim() : "";
  if (!query) throw new Error("query is empty");
  const queryTerms = terms(query);
  const limit = typeof args.limit === "number" ? args.limit : 20;
  const hits = COLLECTIONS_FIXTURE.sessions.flatMap((session) =>
    session.pins.map((pin) => {
      const found = [...queryTerms].filter((term) => terms(`${pin.comment} ${session.page.title}`).has(term)).length;
      return { pin, score: found / queryTerms.size, session };
    }),
  ).filter((hit) => hit.score > 0);
  hits.sort((left, right) => right.score - left.score);
  return {
    hits: hits.slice(0, limit).map(({ pin, score, session }) => ({
      caption: null,
      comment: pin.comment,
      pin: pin.number,
      pinId: pin.pinId,
      score: Math.round(score * 100) / 100,
      session: session.page.title,
      sessionId: session.id,
      url: session.page.url,
    })),
  };
}

// Reads use the extended fixture; anything else falls back to the f3 router
// (the base project, collections and sessions keep their original answers).
export function respondCollections(toolName: string, args: Record<string, unknown>): unknown {
  switch (toolName) {
    case "pinar.list_projects": {
      const limit = requireLimit(args);
      const offset = requireOffset(args);
      return { limit, offset, projects: COLLECTIONS_FIXTURE.projects.slice(offset, offset + limit) };
    }
    case "pinar.list_collections": {
      const projectId = requireText(args, "projectId");
      if (!COLLECTIONS_FIXTURE.projects.some((item) => item.id === projectId)) throw new Error("Project not found");
      const limit = requireLimit(args);
      const offset = requireOffset(args);
      return {
        collections: COLLECTIONS_FIXTURE.collections.filter((item) => item.projectId === projectId).slice(offset, offset + limit),
        limit,
        offset,
      };
    }
    case "pinar.list_sessions": {
      const collectionId = typeof args.collectionId === "string" ? args.collectionId : "";
      const query = typeof args.query === "string" ? args.query.toLowerCase() : "";
      let found = COLLECTIONS_FIXTURE.sessions;
      if (collectionId) found = found.filter((session) => session.collectionId === collectionId);
      if (query) {
        found = found.filter((session) =>
          session.page.title.toLowerCase().includes(query)
          || session.page.url.toLowerCase().includes(query)
          || session.pins.some((pin) => pin.comment.toLowerCase().includes(query)));
      }
      found = [...found].sort((left, right) =>
        collectionId ? left.position - right.position : right.createdAt.localeCompare(left.createdAt));
      return {
        limit: requireLimit(args),
        offset: requireOffset(args),
        sessions: found.slice(requireOffset(args), requireOffset(args) + requireLimit(args)).map(summary),
      };
    }
    case "pinar.list_pins": {
      const session = COLLECTIONS_FIXTURE.sessions.find((item) => item.id === requireText(args, "sessionId"));
      if (!session) throw new Error("Session not found");
      return {
        limit: requireLimit(args),
        offset: requireOffset(args),
        pins: session.pins.slice(requireOffset(args), requireOffset(args) + requireLimit(args)).map(pinView),
      };
    }
    case "pinar.get_pin": {
      const session = COLLECTIONS_FIXTURE.sessions.find((item) => item.id === requireText(args, "sessionId"));
      const pin = session?.pins.find((item) => item.pinId === requireText(args, "pinId"));
      if (!session || !pin) throw new Error("Pin not found");
      return { ok: true, pin: pinView(pin) };
    }
    case "pinar.list_pin_comments": {
      const session = COLLECTIONS_FIXTURE.sessions.find((item) => item.id === requireText(args, "sessionId"));
      if (!session) throw new Error("Session not found");
      requireText(args, "pinId");
      return { comments: [], ok: true };
    }
    case "pinar.get_project_markdown": {
      const project = COLLECTIONS_FIXTURE.projects.find((item) => item.id === requireText(args, "projectId"));
      if (!project) throw new Error("Project not found");
      const collections = COLLECTIONS_FIXTURE.collections.filter((item) => item.projectId === project.id);
      const lines = [
        `# ${project.name}`,
        "",
        "## Coleções",
        "",
        ...collections.map((item) => `- ${item.name}`),
        "",
      ];
      return lines.join("\n");
    }
    case "pinar.get_collection_markdown": {
      const target = COLLECTIONS_FIXTURE.collections.find((item) => item.id === requireText(args, "collectionId"));
      if (!target) throw new Error("Collection not found");
      const sessions = COLLECTIONS_FIXTURE.sessions.filter((item) => item.collectionId === target.id);
      return [`# ${target.name}`, "", "## Sessões", "", ...sessions.map((item) => `- ${item.page.title}`), ""].join("\n");
    }
    case "pinar.get_session_markdown": {
      const session = COLLECTIONS_FIXTURE.sessions.find((item) => item.id === requireText(args, "sessionId"));
      if (!session) throw new Error("Session not found");
      return [`# ${session.page.title}`, "", session.page.url, "", "## Pins", "", ...session.pins.map((pin) => `${pin.number}. ${pin.comment}`), ""].join("\n");
    }
    case "pinar.pins_search":
      return search(args);
    default:
      return respondBase(toolName, args);
  }
}
