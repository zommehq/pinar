import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CURRENT_LEGAL_VERSION,
  LegalDocumentIds,
  isLegalDocumentId,
  legalDocument,
} from "./legal-documents";
import englishMessages from "./ui-locales/en";
import portugueseMessages from "./ui-locales/pt";

describe("public legal documents", () => {
  it("publishes every required policy in Portuguese and English under one version", () => {
    assert.match(CURRENT_LEGAL_VERSION, /^\d{4}-\d{2}-\d{2}$/);
    assert.deepEqual(LegalDocumentIds, [
      "terms",
      "privacy",
      "acceptable-use",
      "retention",
      "refunds",
      "fair-source",
      "eula",
      "subprocessors",
    ]);
    for (const documentId of LegalDocumentIds) {
      const english = legalDocument(documentId, "en");
      const portuguese = legalDocument(documentId, "pt");
      assert.ok(english.body.length > 300);
      assert.ok(portuguese.body.length > 300);
      assert.notEqual(english.title, portuguese.title);
      assert.equal(english.version, CURRENT_LEGAL_VERSION);
      assert.equal(portuguese.version, CURRENT_LEGAL_VERSION);
    }
  });

  it("rejects unknown route identifiers and keeps other UI languages on English legal text", () => {
    assert.equal(isLegalDocumentId("terms"), true);
    assert.equal(isLegalDocumentId("lifetime"), false);
    assert.deepEqual(legalDocument("terms", "es"), legalDocument("terms", "en"));
  });

  it("names Djalma Júnior as operator without a Pinar/we alias", () => {
    const termsEn = legalDocument("terms", "en").body;
    const termsPt = legalDocument("terms", "pt").body;
    const privacyEn = legalDocument("privacy", "en").body;
    const privacyPt = legalDocument("privacy", "pt").body;
    assert.match(termsEn, /Djalma Júnior/);
    assert.match(termsPt, /Djalma Júnior/);
    assert.match(privacyEn, /Djalma Júnior/);
    assert.match(privacyPt, /Djalma Júnior/);
    assert.doesNotMatch(termsEn, /Araújo/);
    assert.doesNotMatch(termsPt, /Araújo/);
    assert.doesNotMatch(termsEn, /\("Pinar", "we", "us"\)/);
    assert.doesNotMatch(termsPt, /\("Pinar", "nós"\)/);
    assert.equal(CURRENT_LEGAL_VERSION, "2026-11-27");
    for (const documentId of LegalDocumentIds) {
      const english = legalDocument(documentId, "en").body;
      const portuguese = legalDocument(documentId, "pt").body;
      assert.match(english, /contact@pinar\.dev/);
      assert.match(portuguese, /contato@pinar\.dev/);
      assert.doesNotMatch(english, /contato@pinar\.dev/);
      assert.doesNotMatch(portuguese, /contact@pinar\.dev/);
      assert.doesNotMatch(english, /gmail\.com/i);
      assert.doesNotMatch(portuguese, /gmail\.com/i);
    }
  });

  it("describes the Vercel AI Gateway as the Pinar Cloud AI path and what reaches it, in English and Portuguese", () => {
    const body = (id: Parameters<typeof legalDocument>[0], language: "en" | "pt") => legalDocument(id, language).body;
    for (const language of ["en", "pt"] as const) {
      const subprocessors = body("subprocessors", language);
      const privacy = body("privacy", language);
      // The AI features run through the Vercel AI Gateway; the dual role and the
      // Article 33, IX + Article 7, V basis now live in the policy (J2/J3), and
      // the subprocessor page keeps the short form pointing at the policy.
      assert.match(subprocessors, /Vercel AI Gateway/);
      assert.match(privacy, /Vercel AI Gateway/);
      assert.match(subprocessors, language === "en" ? /act as processors of Pinar and, for third-party data that you control, as subprocessors/ : /atuam como operadores do Pinar e, para dados de terceiros que você controla, como suboperadores/);
      assert.match(privacy, language === "en" ? /Article 33/ : /art\. 33/);
      assert.match(subprocessors, /vercel\.com\/legal/);
      assert.match(privacy, /vercel\.com\/legal/);
      assert.match(subprocessors, /### Vercel Inc\. \(Vercel AI Gateway\)/);
      assert.match(subprocessors, language === "en" ? /### AI providers through the Vercel AI Gateway/ : /### Provedores de IA por meio do Vercel AI Gateway/);
      assert.match(privacy, language === "en" ? /the AI providers accessed through the Vercel AI Gateway \(Vercel Inc\., United States\)/ : /provedores de IA acessados pelo Vercel AI Gateway \(Vercel Inc\., Estados Unidos\)/);
      // Voice transcription and written reproduction steps also run through the
      // gateway (D5).
      assert.match(subprocessors, language === "en" ? /voice transcription, and written reproduction steps/ : /a transcrição de voz e os passos escritos de reprodução/);
      assert.match(privacy, language === "en" ? /the voice recorded on a pin, to transcribe it/ : /o áudio gravado num pin, para transcrevê-lo/);
      assert.match(privacy, language === "en" ? /written reproduction steps/ : /passos escritos de reprodução/);
      assert.match(body("retention", language), language === "en" ? /90 days after its last message/ : /90 dias após a última mensagem/);
    }
    const privacyEn = body("privacy", "en");
    const privacyPt = body("privacy", "pt");
    const termsEn = body("terms", "en");
    const termsPt = body("terms", "pt");
    // The customer carries the burden for third-party data, with the gateway, in
    // the Policy section 1 and the Terms section 6 (A48).
    const privacySection1En = privacyEn.slice(privacyEn.indexOf("## 1."), privacyEn.indexOf("## 2."));
    const privacySection1Pt = privacyPt.slice(privacyPt.indexOf("## 1."), privacyPt.indexOf("## 2."));
    assert.match(privacySection1En, /you are the controller of that data and are responsible for having a legal basis and for informing the data subjects, including when you use the AI features of Pinar Cloud described in Section 4/);
    assert.match(privacySection1En, /Pinar acts as a processor of that data/);
    assert.match(privacySection1Pt, /você é o controlador desses dados e responde por ter base legal e por informar os titulares, inclusive quando usa os recursos de IA do Pinar Cloud descritos na seção 4/);
    assert.match(privacySection1Pt, /O Pinar atua como operador desses dados/);
    const termsSection6En = termsEn.slice(termsEn.indexOf("## 6."), termsEn.indexOf("## 7."));
    const termsSection6Pt = termsPt.slice(termsPt.indexOf("## 6."), termsPt.indexOf("## 7."));
    assert.match(termsSection6En, /you are the controller and are responsible for having a legal basis and for informing the data subjects/);
    assert.match(termsSection6En, /process that content with AI providers outside Brazil as described in the Privacy Policy\. Pinar processes that content as a processor\./);
    assert.match(termsSection6Pt, /você é o controlador e responde por ter base legal e por informar os titulares/);
    assert.match(termsSection6Pt, /tratam esse conteúdo com provedores de IA fora do Brasil, como descreve a Política de Privacidade\. O Pinar trata esse conteúdo como operador\./);
    // The customer's instruction or acceptance never stands in for the legal
    // basis of third-party data (technical opinion of 22/10, F1).
    for (const text of [termsSection6En, termsSection6Pt, privacySection1En, privacySection1Pt]) {
      assert.doesNotMatch(text, /instruct|instrui/);
    }
    // Cookies (J13): the session and language cookies, and the interface
    // preferences in local storage (every localStorage key of the web app);
    // no advertising or analytics; Cloudflare's own protection cookies.
    assert.match(privacyEn, /a session cookie that keeps you signed in for up to 30 days and is removed when you sign out, a cookie that remembers the language you chose, and your browser's local storage for interface preferences: the language, the theme, the project and collection you last selected, the history view, and whether the assistant panel is open\. Pinar uses no advertising or analytics cookies\./);
    assert.match(privacyPt, /um cookie de sessão que mantém você conectado por até 30 dias e é removido quando você sai, um cookie que lembra o idioma escolhido e o armazenamento local do navegador para preferências da interface: o idioma, o tema, o projeto e a coleção selecionados por último, a visualização do histórico e se o painel do assistente está aberto\. O Pinar não usa cookies de publicidade nem de análise\./);
    assert.match(privacyEn, /Cloudflare, which sits in front of pinar\.dev, may set cookies needed to protect the service/);
    assert.match(privacyPt, /A Cloudflare, que fica na frente do pinar\.dev, pode definir cookies necessários para proteger o serviço/);
    // No background indexing (A53): the pins are indexed only while the
    // assistant answers a message, and the filing choice reads that index.
    assert.match(privacyEn, /used to search your pins and created only while the assistant answers your messages;/);
    assert.match(privacyPt, /usadas para buscar seus pins e criadas só enquanto o assistente responde às suas mensagens;/);
    assert.match(privacyEn, /indexes your pins for search only while the assistant answers one of your messages, never in the background; the automatic collection choice uses the index that already exists/);
    assert.match(privacyPt, /indexa os seus pins para a busca só enquanto o assistente responde a uma mensagem sua, nunca em segundo plano; a escolha automática da coleção usa o índice que já existe/);
    for (const text of [privacyEn, privacyPt]) {
      assert.doesNotMatch(text, /before you ask|antes de você perguntar/);
    }
    // The screenshot goes to the AI for search whatever the agent-copy option
    // says (A24), quoted with the option's real label.
    assert.match(privacyEn, new RegExp(`even when “${englishMessages["dashboard.includeScreenshot"]}” is off`));
    assert.match(privacyPt, new RegExp(`mesmo com a opção “${portugueseMessages["dashboard.includeScreenshot"]}” desligada`));
    // Conversations have their own retention, and the local app's AI never passes through Pinar.
    assert.match(privacyEn, /90 days after their last message/);
    assert.match(privacyPt, /90 dias após a última mensagem/);
    assert.match(privacyEn, /does not pass through Pinar/);
    assert.match(privacyPt, /não passa pelo Pinar/);
    // The public texts keep no model-provider name and no training promise for
    // the AI features (A51). The only zero-retention mention in the whole set is
    // the policy's transparency sentence that Pinar does not request it (J4); the
    // subprocessor page keeps none.
    for (const documentId of ["privacy", "subprocessors"] as const) {
      const english = body(documentId, "en");
      const portuguese = body(documentId, "pt");
      assert.doesNotMatch(english, /Anthropic|DeepSeek|Z\.ai|OpenAI|Google/i);
      assert.doesNotMatch(english, /train/i);
      assert.doesNotMatch(portuguese, /Anthropic|DeepSeek|Z\.ai|OpenAI|Google/i);
      assert.doesNotMatch(portuguese, /treinar|treino/i);
    }
    for (const language of ["en", "pt"] as const) {
      const privacy = body("privacy", language);
      const subprocessors = body("subprocessors", language);
      const zeroRetention = language === "en" ? /zero data retention/gi : /retenção zero/gi;
      assert.equal((privacy.match(zeroRetention) ?? []).length, 1);
      assert.doesNotMatch(subprocessors, zeroRetention);
    }
  });

  it("applies the legal review findings: DPO, dual role, provider retention, own-purpose controller, indexing basis, incident notice, LGPD deadlines, third-party channel, and license exclusion (J1-J9, J12)", () => {
    const body = (id: Parameters<typeof legalDocument>[0], language: "en" | "pt") => legalDocument(id, language).body;
    for (const language of ["en", "pt"] as const) {
      const privacy = body("privacy", language);
      const terms = body("terms", language);
      const subprocessors = body("subprocessors", language);
      if (language === "en") {
        // J1: the data protection officer is named through the existing privacy contact.
        assert.match(privacy, /Data protection officer: \*\*Djalma Júnior\*\*, through the same contact\./);
        // J2/J3: the providers act as processors of Pinar and, for third-party data
        // you control, as subprocessors. Article 33, IX + Article 7, V covers only
        // the account's own data; third-party data rests on the controller's basis (F1).
        assert.match(privacy, /act as processors of Pinar and, for third-party data that you control, as subprocessors/);
        assert.match(privacy, /For your own account data, the transfer is necessary to run the features you invoke under your contract with Pinar \(Article 33, IX, combined with Article 7, V, of the LGPD\)\. For third-party data in your content, it is up to you, as controller, to have a legal basis for using it with these features\./);
        // J4: Pinar does not request zero data retention; providers keep their own periods.
        assert.match(privacy, /Pinar does not request zero data retention, so the providers may retain the data from each request for the periods in their own terms/);
        // J5: Pinar is controller for its own purposes.
        assert.match(privacy, /When we process that data for our own purposes, such as security, fraud and abuse prevention, and legal compliance, we act as controller/);
        // J8: the screenshot description and pin indexing run the features you use;
        // no blanket contract basis, since screenshots carry third-party data (F1).
        assert.match(privacy, /The description of screenshots and the indexing of pins for search are done to run the AI features you use\./);
        // J9: a relevant incident is reported to the ANPD and to the data subjects.
        assert.match(privacy, /If a security incident may cause relevant risk or harm to the data subjects, we will notify the ANPD and the affected data subjects, as required by law\./);
        // J12: requests are answered within the LGPD time limits.
        assert.match(privacy, /We will respond within the LGPD time limits\./);
        // J6: a third party who appears in submitted content is pointed to the customer.
        assert.match(privacy, /If you appear in content a customer sent to Pinar \(for example, in a screenshot\) and are not a user of the service, direct your request to the person who sent the content, who is the controller of that data\./);
        assert.match(privacy, /If you contact us, we will forward the request to the customer when we can identify them\./);
        // J7: the license never includes training AI models on your content.
        assert.match(terms, /That license does not include using your content to train AI models\./);
      } else {
        // J1: encarregado indicado pelo mesmo contato de privacidade.
        assert.match(privacy, /Encarregado pelo tratamento de dados pessoais: \*\*Djalma Júnior\*\*, pelo mesmo contato\./);
        // J2/J3: duplo papel operador/suboperador; o art. 33, IX + art. 7º, V vale
        // só para os dados da própria conta, e terceiros dependem do controlador (F1).
        assert.match(privacy, /atuam como operadores do Pinar e, para dados de terceiros que você controla, como suboperadores/);
        assert.match(privacy, /Para os dados da sua própria conta, a transferência é necessária para executar os recursos que você aciona no seu contrato com o Pinar \(art\. 33, IX, combinado com o art\. 7º, V, da LGPD\)\. Para dados de terceiros no seu conteúdo, cabe a você, como controlador, ter base legal para usá-los nesses recursos\./);
        // J4: o Pinar não solicita retenção zero; os provedores mantêm os prazos dos próprios termos.
        assert.match(privacy, /O Pinar não solicita retenção zero de dados, então os provedores podem reter os dados de cada pedido pelos prazos dos próprios termos/);
        // J5: o Pinar é controlador para finalidades próprias.
        assert.match(privacy, /Quando tratamos esses dados para finalidades próprias, como segurança, prevenção a fraude e abuso e cumprimento da lei, atuamos como controlador/);
        // J8: a descrição dos screenshots e a indexação dos pins executam os recursos
        // que você usa, sem base contratual genérica (F1).
        assert.match(privacy, /A descrição dos screenshots e a indexação dos pins para busca são feitas para executar os recursos de IA que você usa\./);
        // J9: incidente relevante é comunicado à ANPD e aos titulares.
        assert.match(privacy, /Se um incidente de segurança puder gerar risco ou dano relevante aos titulares, comunicaremos a ANPD e os titulares afetados, conforme a lei\./);
        // J12: resposta nos prazos da LGPD.
        assert.match(privacy, /Responderemos nos prazos da LGPD\./);
        // J6: o terceiro que aparece no conteúdo enviado é encaminhado ao cliente.
        assert.match(privacy, /Se você aparece no conteúdo que um cliente enviou ao Pinar \(por exemplo, num screenshot\) e não é usuário do serviço, dirija o pedido a quem enviou o conteúdo, que é o controlador desses dados\./);
        assert.match(privacy, /Se nos procurar, encaminharemos o pedido ao cliente quando pudermos identificá-lo\./);
        // J7: a licença não inclui treinar modelos de IA com o conteúdo.
        assert.match(terms, /Essa licença não inclui usar o seu conteúdo para treinar modelos de IA\./);
      }
      // J3: a página de suboperadores mantém o raciocínio em forma curta.
      assert.match(subprocessors, language === "en" ? /act as processors of Pinar and, for third-party data that you control, as subprocessors; processing may take place outside Brazil in the circumstances described in the Privacy Policy/ : /atuam como operadores do Pinar e, para dados de terceiros que você controla, como suboperadores; o tratamento pode ocorrer fora do Brasil nas hipóteses da Política de Privacidade/);
    }
  });

  it("describes the real production infrastructure: Hetzner hosting, the Cloudflare proxy/CDN/protection with R2 and the email, and the 14-day database backups (J10)", () => {
    const body = (id: Parameters<typeof legalDocument>[0], language: "en" | "pt") => legalDocument(id, language).body;
    for (const language of ["en", "pt"] as const) {
      const subprocessors = body("subprocessors", language);
      const privacy = body("privacy", language);
      const retention = body("retention", language);
      // Hetzner hosts the application server and the database, with the backups,
      // in Falkenstein, Germany, and gets no link (no verified URL).
      const hetznerEntry = subprocessors.slice(subprocessors.indexOf("### Hetzner Online GmbH"), subprocessors.indexOf("### Stripe"));
      assert.match(hetznerEntry, language === "en" ? /hosts the Pinar Cloud application server and the database, including the backups/ : /hospedagem dos servidores da aplicação e do banco de dados, com os backups/);
      assert.match(hetznerEntry, language === "en" ? /Germany \(Falkenstein\)/ : /Alemanha \(Falkenstein\)/);
      assert.doesNotMatch(hetznerEntry, /https?:\/\//);
      // The Cloudflare entry covers the proxy/CDN/protection, the R2 storage of the
      // uploaded files and the transactional email, and no longer names Workers, D1
      // or Workers AI, which no longer run in production.
      const cloudflareEntry = subprocessors.slice(subprocessors.indexOf("### Cloudflare"), subprocessors.indexOf("### Hetzner Online GmbH"));
      assert.doesNotMatch(cloudflareEntry, /Workers|D1/i);
      assert.match(cloudflareEntry, language === "en" ? /proxy, CDN, and protection/ : /proxy, CDN e proteção/);
      assert.match(cloudflareEntry, /R2/);
      assert.match(cloudflareEntry, language === "en" ? /transactional email/ : /e-mail transacional/);
      assert.match(cloudflareEntry, /cloudflare\.com\/gdpr\/subprocessors/);
      // The policy says where the service is hosted; the retention policy gives the
      // database backups their ~14-day window.
      assert.match(privacy, language === "en" ? /the hosted service runs on servers in Germany/ : /a hospedagem do serviço fica na Alemanha/);
      assert.match(retention, language === "en" ? /until normal rotation \(about 14 days for the database\)/ : /até a rotação normal \(cerca de 14 dias para o banco de dados\)/);
    }
  });

  it("describes Pro benefits without offering a one-time plan", () => {
    const terms = legalDocument("terms", "en").body;
    const fairSource = legalDocument("fair-source", "en").body;
    assert.match(terms, /2 GB/);
    assert.match(terms, /one-time allocation of 500 AI credits/);
    assert.doesNotMatch(terms, /Founder|Lifetime|500 bonus AI credits/);
    assert.match(fairSource, /active subscription/);
    assert.match(fairSource, /not OSI-approved Open Source/);
  });

  it("no longer offers an own AI endpoint in Pinar Cloud nor claims unproven transfer safeguards", () => {
    const body = (id: Parameters<typeof legalDocument>[0], language: "en" | "pt") => legalDocument(id, language).body;
    for (const language of ["en", "pt"] as const) {
      // Pinar Cloud dropped the customer's own AI endpoint (BYOK); only the
      // local app's own endpoint, which never passes through Pinar, remains.
      for (const documentId of ["privacy", "terms", "subprocessors"] as const) {
        assert.doesNotMatch(body(documentId, language), language === "en" ? /Your own AI endpoint|AI endpoint you configure yourself|connection test/ : /Seu próprio endpoint de IA|endpoint de IA que você configura por sua conta|teste de conexão/);
      }
      // Section 4 lists the providers without asserting contract safeguards the
      // service cannot show yet (technical opinion of 22/10, point 3).
      assert.doesNotMatch(body("privacy", language), language === "en" ? /legally recognized safeguards/ : /salvaguardas reconhecidas em lei/);
    }
  });
});

describe("software license (EULA) and historical license notice", () => {
  const eulaSource = readFileSync(fileURLToPath(new URL("../../../../EULA.md", import.meta.url)), "utf8");

  function canonicalSection(source: string, header: string, nextHeader: string | null): string {
    const lines = source.split("\n");
    const start = lines.findIndex((line) => line === header);
    assert.ok(start >= 0, `EULA.md must contain the ${header} section`);
    const end = nextHeader === null
      ? lines.length
      : lines.findIndex((line, index) => index > start && line === nextHeader);
    assert.ok(end > start, `EULA.md must contain ${nextHeader} after ${header}`);
    return lines.slice(start, end).join("\n").trimEnd();
  }

  // The canonical EULA sections carry hard line wraps; phrase assertions run on
  // whitespace-normalized text (the exact-section tests above stay byte-exact).
  const flat = (text: string): string => text.replace(/\s+/g, " ");

  it("accepts the eula route id with the current legal policy version and bilingual titles", () => {
    assert.equal(isLegalDocumentId("eula"), true);
    assert.equal(isLegalDocumentId("eula-extra"), false);
    const english = legalDocument("eula", "en");
    const portuguese = legalDocument("eula", "pt");
    assert.equal(english.id, "eula");
    assert.equal(english.title, "Pinar Software License");
    assert.equal(portuguese.title, "Licença de Uso do Software");
    assert.equal(english.version, CURRENT_LEGAL_VERSION);
    assert.equal(CURRENT_LEGAL_VERSION, "2026-11-27");
    assert.equal(english.version, "2026-11-27");
    assert.equal(portuguese.version, "2026-11-27");
  });

  it("serves the exact canonical EULA section per language, with English fallback for other UI languages", () => {
    const english = legalDocument("eula", "en").body;
    const portuguese = legalDocument("eula", "pt").body;
    assert.equal(english, canonicalSection(eulaSource, "## English", "## Português"));
    assert.equal(portuguese, canonicalSection(eulaSource, "## Português", null));
    assert.doesNotMatch(english, /## Português/);
    assert.doesNotMatch(portuguese, /## English/);
    assert.match(english, /contact@pinar\.dev/);
    assert.doesNotMatch(english, /contato@pinar\.dev/);
    assert.match(portuguese, /contato@pinar\.dev/);
    assert.doesNotMatch(portuguese, /contact@pinar\.dev/);
    // UI languages without their own legal text keep the English document.
    assert.deepEqual(legalDocument("eula", "es"), legalDocument("eula", "en"));
    assert.deepEqual(legalDocument("eula", "ja"), legalDocument("eula", "en"));
  });

  it("keeps local use free with no Cloud account, and preserves statutory, earlier and third-party rights", () => {
    for (const language of ["en", "pt"] as const) {
      const body = flat(legalDocument("eula", language).body);
      if (language === "en") {
        assert.match(body, /without a local license fee/);
        assert.match(body, /does not require a Cloud account or subscription/);
        assert.match(body, /These limits do not restrict rights that cannot lawfully be excluded/);
        assert.match(body, /Nothing here excludes or limits mandatory consumer rights, statutory warranties, remedies/);
        assert.match(body, /This license does not revoke or replace permissions already granted for earlier copies or versions/);
        assert.match(body, /Third-party components remain governed by their own licenses/);
      } else {
        assert.match(body, /sem cobrança de licença local/);
        assert.match(body, /não exige conta ou assinatura Cloud/);
        assert.match(body, /Esses limites não restringem direitos que não possam ser legalmente afastados/);
        assert.match(body, /Nada aqui exclui ou limita direitos obrigatórios do consumidor, garantias legais, reparações/);
        assert.match(body, /Esta licença não revoga nem substitui permissões já concedidas para cópias ou versões anteriores/);
        assert.match(body, /Componentes de terceiros continuam regidos por suas próprias licenças/);
      }
    }
  });

  it("keeps the explicit 12-month support period distinct from the no-expiry local use grant", () => {
    const english = flat(legalDocument("eula", "en").body);
    const portuguese = flat(legalDocument("eula", "pt").body);
    assert.match(english, /12 months from that version's first publication/);
    assert.match(english, /no fixed expiry; the technical support period below is a different matter/);
    assert.match(english, /Its end does not disable your installed copy or end the local use permission/);
    assert.match(portuguese, /12 meses contados da primeira publicação/);
    assert.match(portuguese, /não tem vencimento fixo; o prazo de suporte técnico abaixo é uma questão diferente/);
    assert.match(portuguese, /Seu término não desativa a cópia instalada nem encerra a permissão de uso local/);
  });

  it("states the public FSL-1.1-MIT source license in the EULA and the Terms", () => {
    const eulaEnglish = flat(legalDocument("eula", "en").body);
    const eulaPortuguese = flat(legalDocument("eula", "pt").body);
    assert.match(eulaEnglish, /Copyright © 2026 DJALMAJR LTDA/);
    assert.match(eulaPortuguese, /Copyright © 2026 DJALMAJR LTDA/);
    assert.match(eulaEnglish, /source code is public under the Functional Source License/);
    assert.match(eulaPortuguese, /código-fonte do Pinar é público sob a Functional Source License/);
    for (const text of [eulaEnglish, eulaPortuguese]) {
      assert.match(text, /FSL-1\.1-MIT/);
      assert.match(text, /official Pinar binaries and packages|binários e pacotes oficiais do Pinar/);
      assert.doesNotMatch(text, /source repository is private/i);
      assert.doesNotMatch(text, /publishing Pinar's private source/i);
      assert.doesNotMatch(text, /repositório do código é privado/i);
      assert.doesNotMatch(text, /publicar o código privado/i);
    }
    const termsEnglish = legalDocument("terms", "en").body;
    const termsPortuguese = legalDocument("terms", "pt").body;
    assert.match(termsEnglish, /The desktop application, local helper and browser extension in distributions that include the Pinar Software License are governed by that software license, available at \/legal\/eula\. Earlier copies and third-party components keep their own licenses\. Pinar's source code is public under the FSL-1\.1-MIT license; see LICENSE\./);
    assert.match(termsPortuguese, /O aplicativo desktop, o helper local e a extensão de navegador nas distribuições que incluem a Licença de Uso do Software do Pinar são regidos por essa licença de software, disponível em \/legal\/eula\. Cópias anteriores e componentes de terceiros mantêm suas próprias licenças\. O código-fonte do Pinar é público sob a licença FSL-1\.1-MIT; veja LICENSE\./);
  });

  it("keeps /legal/fair-source as a backwards-compatible historical license notice", () => {
    assert.equal(isLegalDocumentId("fair-source"), true);
    const english = legalDocument("fair-source", "en");
    const portuguese = legalDocument("fair-source", "pt");
    assert.equal(english.title, "Historical License Notice");
    assert.equal(portuguese.title, "Aviso Histórico de Licença");
    // The earlier source-private claim is gone: the current source license is
    // public FSL-1.1-MIT, while the software license still governs the official
    // packages and the software remains non-OSI-approved.
    assert.doesNotMatch(english.body, /publishes its source code/i);
    assert.doesNotMatch(english.body, /source repository is private/i);
    assert.match(english.body, /not OSI-approved Open Source/);
    assert.match(english.body, /The source code is public under the FSL-1\.1-MIT license/);
    // Local use is free under the EULA; the Cloud stays governed by the Terms.
    assert.match(english.body, /\/legal\/eula/);
    assert.match(english.body, /Terms of Service/);
    assert.match(english.body, /active subscription/);
    // Earlier copies keep the license they received, including its stated
    // future change, and the archive is reference only.
    assert.match(english.body, /licenses\/legacy-license\.txt/);
    assert.match(english.body, /is not a claim that the earlier text equals the standard Functional Source License/);
    assert.match(english.body, /not a new grant for later additions/);
    assert.match(english.body, /Nothing on this page or at \/legal\/eula applies retroactively over permissions already granted/);
    const archivedText = readFileSync(fileURLToPath(new URL("../../../../licenses/legacy-license.txt", import.meta.url)), "utf8");
    assert.ok(english.body.endsWith(archivedText), "the public historical notice must make the complete original text available");
    assert.ok(portuguese.body.endsWith(archivedText), "the historical text stays unmodified in either language");
    assert.match(portuguese.body, /licenças anteriores/);
    assert.match(portuguese.body, /Aviso histórico/);
    assert.match(portuguese.body, /licenças separadas/);
    assert.doesNotMatch(english.body, /\$\{OPERATOR_CONTACT_EMAIL/);
  });
});
