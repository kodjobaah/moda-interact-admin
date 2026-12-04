#!/usr/bin/env node
// Run from moda-interact-admin/scripts/. No Meta requests or schema changes.
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

// Proposed translations. Review ALL of them before passing --approve-translations.
// The existing response.body slot is supplied by Background; it is not translated here.
const COPY = {
  en: ["I'd be happy to help. Could you confirm which basket you mean?", "If options are listed, reply with the corresponding number. You can also reply directly to the original checkout recovery message for that basket."],
  "zh-Hans": ["我很乐意为您提供帮助。请确认您指的是哪个购物篮。", "如果列出了选项，请回复相应的数字。您也可以直接回复该购物篮原先的结账恢复消息。"],
  "zh-Hant": ["我很樂意為您提供協助。請確認您指的是哪個購物車。", "如果列出了選項，請回覆相應的數字。您也可以直接回覆該購物車原先的結帳恢復訊息。"],
  cs: ["Rádi vám pomůžeme. Můžete upřesnit, který nákupní košík máte na mysli?", "Pokud jsou uvedeny možnosti, odpovězte příslušným číslem. Můžete také přímo odpovědět na původní zprávu s připomenutím nákupu pro daný košík."],
  da: ["Vi vil gerne hjælpe. Kan du bekræfte, hvilken indkøbskurv du mener?", "Hvis der vises valgmuligheder, så svar med det relevante nummer. Du kan også svare direkte på den oprindelige påmindelse om at gennemføre købet for den pågældende kurv."],
  nl: ["We helpen je graag. Kun je aangeven welk winkelmandje je bedoelt?", "Als er opties worden weergegeven, antwoord dan met het bijbehorende nummer. Je kunt ook rechtstreeks reageren op het oorspronkelijke bericht over het afronden van die bestelling."],
  fi: ["Autamme mielellämme. Voisitko vahvistaa, mitä ostoskoria tarkoitat?", "Jos vaihtoehtoja on lueteltu, vastaa vastaavalla numerolla. Voit myös vastata suoraan kyseistä ostoskoria koskevaan alkuperäiseen ostosmuistutukseen."],
  fr: ["Nous serons ravis de vous aider. Pouvez-vous préciser de quel panier il s’agit ?", "Si des options sont proposées, répondez avec le numéro correspondant. Vous pouvez également répondre directement au message initial vous invitant à finaliser l’achat pour ce panier."],
  de: ["Wir helfen Ihnen gerne. Können Sie bestätigen, welchen Warenkorb Sie meinen?", "Wenn Optionen angezeigt werden, antworten Sie mit der entsprechenden Nummer. Sie können auch direkt auf die ursprüngliche Erinnerung zum Abschluss des Einkaufs für diesen Warenkorb antworten."],
  it: ["Saremo lieti di aiutarti. Puoi confermare a quale carrello ti riferisci?", "Se sono elencate delle opzioni, rispondi con il numero corrispondente. Puoi anche rispondere direttamente al messaggio originale che ti invitava a completare l’acquisto per quel carrello."],
  ja: ["お手伝いいたします。どのカートについてのお問い合わせか教えていただけますか？", "選択肢が表示されている場合は、該当する番号を返信してください。そのカートの購入手続き再開を案内した最初のメッセージに直接返信することもできます。"],
  ko: ["기꺼이 도와드리겠습니다. 어떤 장바구니를 말씀하시는지 확인해 주시겠어요?", "선택지가 표시되어 있다면 해당 번호로 답장해 주세요. 해당 장바구니의 구매 완료를 안내한 원래 메시지에 직접 답장하셔도 됩니다."],
  nb: ["Vi hjelper deg gjerne. Kan du bekrefte hvilken handlekurv du mener?", "Hvis det vises alternativer, svar med det aktuelle nummeret. Du kan også svare direkte på den opprinnelige påminnelsen om å fullføre kjøpet for den aktuelle handlekurven."],
  pl: ["Chętnie pomożemy. Czy możesz potwierdzić, o który koszyk chodzi?", "Jeśli wyświetlono opcje, odpowiedz odpowiednim numerem. Możesz też odpowiedzieć bezpośrednio na pierwotną wiadomość z przypomnieniem o dokończeniu zakupów dla tego koszyka."],
  "pt-BR": ["Teremos prazer em ajudar. Você pode confirmar a qual carrinho se refere?", "Se houver opções listadas, responda com o número correspondente. Você também pode responder diretamente à mensagem original para concluir a compra desse carrinho."],
  "pt-PT": ["Teremos todo o gosto em ajudar. Pode confirmar a que carrinho se refere?", "Se forem apresentadas opções, responda com o número correspondente. Também pode responder diretamente à mensagem original para concluir a compra desse carrinho."],
  es: ["Estaremos encantados de ayudarte. ¿Puedes confirmar a qué carrito te refieres?", "Si aparecen opciones, responde con el número correspondiente. También puedes responder directamente al mensaje original para finalizar la compra de ese carrito."],
  sv: ["Vi hjälper dig gärna. Kan du bekräfta vilken varukorg du menar?", "Om alternativ visas, svara med motsvarande nummer. Du kan också svara direkt på den ursprungliga påminnelsen om att slutföra köpet för den aktuella varukorgen."],
  th: ["เรายินดีช่วยเหลือคุณ กรุณายืนยันว่าคุณหมายถึงตะกร้าสินค้าใด", "หากมีตัวเลือกแสดงอยู่ โปรดตอบกลับด้วยหมายเลขที่ตรงกับตัวเลือกนั้น คุณยังสามารถตอบกลับข้อความเดิมที่แจ้งให้ดำเนินการสั่งซื้อของตะกร้านั้นให้เสร็จสิ้นได้โดยตรง"],
  tr: ["Size yardımcı olmaktan memnuniyet duyarız. Hangi alışveriş sepetini kastettiğinizi doğrulayabilir misiniz?", "Seçenekler listelenmişse ilgili numarayla yanıt verin. Ayrıca o sepetteki alışverişi tamamlamanızı hatırlatan ilk mesaja doğrudan yanıt verebilirsiniz."],
};

const PRODUCTION_DATABASE = "moda_interact_postgres_production";
const DEFINITION_ID = /^wtdef_[a-f0-9]{64}$/;
const SCRIPT = "initialize-routing-clarification";

function astFor(tag) {
  const [header, footer] = COPY[tag];
  return {
    schemaVersion: 1,
    family: "MODA_CONVERSATION_WRAPPER",
    sourceLanguageTag: "en",
    audience: "ROUTER",
    header: [{ type: "text", value: header }],
    body: [{ type: "slot", name: "response.body" }],
    footer: [{ type: "text", value: footer }],
    conditionals: [],
  };
}

// Use the exact same public dependency resolution approach as Admin's
// initialize-conversation-wrapper.mjs (native ESM, local TS source bundled).
async function loadAdminHelpers(temp) {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const { build } = await import("esbuild");
  const outfile = path.join(temp, "helpers.mjs");
  await build({
    absWorkingDir: root,
    stdin: {
      resolveDir: root,
      loader: "ts",
      contents: `
        export { makeImmutableAuthoringRecord } from './src/lib/admin/whatsapp-templates/authoring/compiler.ts';
        export { templateHash, definitionIdForSubmit } from './src/lib/admin/whatsapp-templates/authoring/identifiers.ts';
        export { stableJson } from './src/lib/admin/whatsapp-templates/authoring/canonical.ts';
        export { insertTemplateRecordInTransaction } from './src/lib/admin/whatsapp-templates/authoring/repository.ts';
        export { REVIEW_LANGUAGES } from './src/lib/admin/whatsapp-templates/compilation/language-codes.ts';
        export { checkWrapperEligibility } from './src/lib/admin/whatsapp-templates/wrappers/eligibility.ts';
        export { activateConversationWrapperInTransaction } from './src/lib/admin/whatsapp-templates/wrappers/service.ts';
        export { renderPreparedWrapper } from '@modainteract/moda-interact-shared/commerce/presentation';
      `,
    },
    outfile,
    bundle: true,
    packages: "external",
    platform: "node",
    format: "esm",
    target: "node22",
    logLevel: "silent",
    plugins: [{
      name: "installed-public-dependencies",
      setup(api) {
        api.onResolve({ filter: /^[^./]/ }, (args) => {
          if (args.path.startsWith("@/")) return;
          return { path: import.meta.resolve(args.path), external: true };
        });
      },
    }],
  });
  return import(pathToFileURL(outfile).href);
}

function requireCondition(condition, message) {
  if (!condition) throw new Error(message);
}

function parseInput(args) {
  const { values: v, tokens } = parseArgs({
    args,
    strict: true,
    allowPositionals: false,
    tokens: true,
    options: {
      environment: { type: "string" },
      "expected-database": { type: "string" },
      "actor-admin-email": { type: "string" },
      reason: { type: "string" },
      "dry-run": { type: "boolean" },
      apply: { type: "boolean" },
      activate: { type: "boolean" },
      "approve-translations": { type: "boolean" },
      "expected-definition-id": { type: "string" },
      "expected-version": { type: "string" },
    },
  });
  const names = tokens.filter(t => t.kind === "option").map(t => t.name);
  requireCondition(names.length === new Set(names).size, "Duplicate option");
  requireCondition(["test", "production"].includes(v.environment), "Use --environment=test or --environment=production");
  requireCondition(process.env.DEPLOYMENT_ENVIRONMENT_NAME?.trim().toLowerCase() === v.environment, "DEPLOYMENT_ENVIRONMENT_NAME must match --environment");
  requireCondition(Boolean(process.env.DATABASE_URL?.trim()), "DATABASE_URL must already be configured for the target environment");
  const database = v["expected-database"];
  requireCondition(typeof database === "string" && /^[a-zA-Z0-9_-]+$/.test(database), "Specify --expected-database using the actual database name");
  requireCondition(v.environment === "production" ? database === PRODUCTION_DATABASE : !/prod/i.test(database), "Database name does not match the requested environment");
  const email = v["actor-admin-email"]?.trim().toLowerCase();
  requireCondition(typeof email === "string" && /^\S+@\S+\.\S+$/.test(email) && email.length <= 320 && !/[\u0000-\u001f\u007f]/.test(email), "Supply an existing SUPER_ADMIN email");
  const reason = v.reason?.trim();
  requireCondition(typeof reason === "string" && reason.length >= 10 && reason.length <= 500, "Supply an audit reason of 10–500 characters");
  requireCondition(!(v.apply && v["dry-run"]), "Choose --dry-run or --apply, not both");
  requireCondition(!v.apply || v["approve-translations"], "Review all 20 translations first; --apply requires --approve-translations");
  const expectedId = v["expected-definition-id"];
  const expectedVersion = v["expected-version"];
  if (v.activate) {
    requireCondition(v.apply, "--activate requires --apply");
    requireCondition((expectedId === "none" && expectedVersion === "none") || (DEFINITION_ID.test(expectedId ?? "") && /^\d+$/.test(expectedVersion ?? "") && Number.isSafeInteger(Number(expectedVersion))), "Activation requires the exact current definition ID and version from dry-run (or none/none)");
  } else {
    requireCondition(expectedId === undefined && expectedVersion === undefined, "Expected pointer flags require --activate");
  }
  return { environment: v.environment, database, email, reason, apply: Boolean(v.apply), activate: Boolean(v.activate), expectedId: expectedId === "none" ? null : expectedId, expectedVersion: expectedVersion === "none" ? null : Number(expectedVersion) };
}

// Stable submission ID for identical content. A copy change creates a new
// immutable definition rather than overwriting an earlier approved revision.
function submissionId(helpers) {
  const h = createHash("sha256").update(SCRIPT + ":" + helpers.stableJson(COPY)).digest("hex");
  return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`;
}

async function initialize(input, db, Prisma, helpers) {
  const tags = [...helpers.REVIEW_LANGUAGES];
  requireCondition(tags.length === 20 && new Set(tags).size === 20 && Object.keys(COPY).length === 20 && tags.every(tag => Object.hasOwn(COPY, tag)) && tags.includes("en"), "Script copy does not match Admin's canonical 20 languages");
  const locales = new Map(tags.map(tag => {
    const ast = astFor(tag);
    const record = helpers.makeImmutableAuthoringRecord(ast);
    const contentHash = helpers.templateHash(record.prepared);
    const render = helpers.renderPreparedWrapper({
      prepared: record.prepared,
      responseBody: "[basket options supplied by Background]",
      context: { conversationId: "", shopId: "", conversationLanguageTag: tag, merchantLanguageTag: null, variables: {}, checkoutAvailable: false },
    });
    requireCondition(render.kind === "rendered", `Wrapper rendering failed for ${tag}`);
    return [tag, { ast, record, contentHash, preview: render.body }];
  }));
  const english = locales.get("en");
  const sourceHash = helpers.templateHash(english.ast);
  const exact = (definition) => {
    if (!definition || definition.sourceHash !== sourceHash || definition.providerTemplateName !== null || definition.category !== null || definition.purpose !== null || definition.offerType !== null || !helpers.checkWrapperEligibility(definition, "ROUTER").eligible) return false;
    return definition.locales.every(locale => {
      const desired = locales.get(locale.languageTag);
      return desired && locale.contentHash === desired.contentHash && helpers.stableJson(locale.localeAst) === helpers.stableJson(desired.record);
    });
  };
  return db.$transaction(async tx => {
    const [identity] = await tx.$queryRaw`SELECT current_database() AS name, transaction_timestamp() AS now`;
    requireCondition(identity?.name === input.database, "Connected database does not match --expected-database; no writes performed");
    const actor = await tx.platformAdmin.findUnique({ where: { email: input.email }, select: { id: true, role: true, active: true } });
    requireCondition(actor?.active && actor.role === "SUPER_ADMIN", "Actor must be an active SUPER_ADMIN in the target database");
    const slot = await tx.whatsAppConversationWrapperActiveSlot.findUnique({ where: { audience: "ROUTER" } });
    const currentPointer = slot ? { definitionId: slot.definitionId, editVersion: slot.editVersion } : null;
    const active = slot ? await tx.whatsAppTemplateDefinition.findUnique({ where: { id: slot.definitionId }, include: { locales: true } }) : null;
    const plannedId = helpers.definitionIdForSubmit(actor.id, submissionId(helpers));
    const existing = await tx.whatsAppTemplateDefinition.findUnique({ where: { id: plannedId }, include: { locales: true } });
    requireCondition(!existing || (existing.createdByAdminId === actor.id && exact(existing)), "Existing planned definition differs from immutable desired content");
    const activeMatches = exact(active) && active.status === "PUBLISHED" && Boolean(active.publishedAt);
    const definitionId = activeMatches ? active.id : plannedId;
    const result = { environment: input.environment, database: identity.name, audience: "ROUTER", currentPointer, definitionId, localeCount: tags.length, sourceHash, status: "DRY_RUN", action: activeMatches ? "UNCHANGED" : existing ? "REUSE_SAVED_DEFINITION" : "CREATE_DEFINITION", previews: Object.fromEntries(tags.map(tag => [tag, locales.get(tag).preview])) };
    if (!input.apply) return result;
    if (activeMatches) return { ...result, status: "UNCHANGED", activePointer: currentPointer };
    if (input.activate) requireCondition((slot?.definitionId ?? null) === input.expectedId && (slot?.editVersion ?? null) === input.expectedVersion, "Active ROUTER pointer changed; rerun dry-run before activation");
    const auditMetadata = { script: SCRIPT, environment: input.environment, reviewedLanguageTags: tags, sourceHash, operatorTranslationApproval: true, previousDefinitionId: slot?.definitionId ?? null };
    if (!existing) {
      await helpers.insertTemplateRecordInTransaction(tx, { id: plannedId, actorAdminId: actor.id, sourceHash, contentHash: english.contentHash, providerName: null, clonedFromDefinitionId: null, draft: english.ast, record: english.record, auditReason: input.reason, auditMetadata });
      for (const tag of tags.filter(tag => tag !== "en")) {
        const locale = locales.get(tag);
        await tx.whatsAppTemplateLocale.create({ data: { definitionId: plannedId, languageTag: tag, providerLanguageCode: null, localeAst: locale.record, contentHash: locale.contentHash, status: "REVIEWED", reviewedAt: identity.now, reviewedByAdminId: actor.id } });
      }
      const saved = await tx.whatsAppTemplateDefinition.findUniqueOrThrow({ where: { id: plannedId }, include: { locales: true } });
      const eligible = helpers.checkWrapperEligibility(saved, "ROUTER");
      requireCondition(eligible.eligible && exact(saved), `Saved wrapper is not eligible: ${eligible.reason ?? "content mismatch"}`);
    }
    if (!input.activate) return { ...result, status: existing ? "UNCHANGED" : "CREATED", activePointer: currentPointer };
    const activated = await helpers.activateConversationWrapperInTransaction({ audience: "ROUTER", definitionId: plannedId, expectedDefinitionId: input.expectedId, expectedVersion: input.expectedVersion, reason: input.reason }, { tx, principal: actor, now: identity.now, auditMetadata });
    return { ...result, status: "ACTIVATED", activePointer: { definitionId: plannedId, editVersion: activated.editVersion } };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 15_000 });
}

async function main() {
  const input = parseInput(process.argv.slice(2));
  const temp = await mkdtemp(path.join(tmpdir(), "moda-router-clarification-"));
  let db;
  try {
    const helpers = await loadAdminHelpers(temp);
    const { Prisma, PrismaClient } = await import("@prisma/client");
    db = new PrismaClient();
    const result = await initialize(input, db, Prisma, helpers);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    try { await db?.$disconnect(); }
    finally { await rm(temp, { recursive: true, force: true }); }
  }
}

main().catch(error => {
  // Never print connection strings or raw query parameters.
  const message = String(error?.message ?? error)
    .replace(/(?:postgres(?:ql)?|https?):\/\/[^\s"']+/gi, "[REDACTED_URL]")
    .replace(/\b(?:password|token|secret|api[_-]?key)\s*[:=]\s*[^\s,;]+/gi, "[REDACTED_CREDENTIAL]")
    .slice(0, 1500);
  console.error(JSON.stringify({ status: "FAILED", errorType: error?.name ?? "Error", errorCode: error?.code ?? null, message }));
  process.exitCode = 1;
});
