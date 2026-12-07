"use client";
import { DEFAULT_RECOVERY_OPT_OUT } from "@/lib/admin/whatsapp-templates/authoring/recovery-opt-out";
import { standaloneInitialReplyText } from "@/lib/admin/whatsapp-templates/authoring/initial-reply-instructions";
import {
  eligibleHeaderVariables,
  eligibleVariables,
} from "@/lib/admin/whatsapp-templates/authoring/registry";
import type {
  AuthoringIssue,
  ContentNode,
  TemplateAst,
  TextNode,
} from "@/lib/admin/whatsapp-templates/authoring/types";
import { TemplateBodyEditor } from "./template-body-editor";
import { TemplateHeaderEditor } from "./template-header-editor";
import { TemplateFooterEditor } from "./template-footer-editor";
import { TemplateButtonsEditor } from "./template-buttons-editor";
import { WrapperStructureEditor } from "./wrapper-structure-editor";
import { ShopBrandMediaHeaderSection } from "../media/shop-brand-media-header-section";
import type { ShopBrandMediaController } from "../media/use-shop-brand-media-role";

export function TemplateContentEditor({
  draft,
  onChange,
  issues = [],
  media,
}: {
  draft: TemplateAst;
  onChange: (draft: TemplateAst) => void;
  issues?: AuthoringIssue[];
  media?: ShopBrandMediaController;
}) {
  const forField = (path: string) =>
    issues.filter(
      (issue) => issue.path === path || issue.path.startsWith(`${path}.`),
    );
  return (
    <section
      className="space-y-5 rounded-xl border border-slate-200 bg-white p-4 sm:p-6"
      aria-label="Template content"
    >
      <div>
        <h2 className="text-base font-semibold text-slate-900">
          Message content
        </h2>
        <p className="text-sm text-slate-500">
          Write naturally; variables are inserted as inline tokens and compiled
          into typed AST nodes.
        </p>
      </div>
      {draft.family === "META_RECOVERY" ? (
        <>
          <div className="space-y-2" aria-label="Meta header format">
            <p className="text-sm font-semibold">Header format</p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="metaHeaderFormat"
                checked={!draft.shopBrandMediaRole}
                onChange={() =>
                  onChange({
                    ...draft,
                    shopBrandMediaRole: undefined,
                    shopIdentityInImage: undefined,
                  })
                }
              />
              Text or no header
            </label>
            <p className="text-xs text-slate-600">
              Choose a ShopBrand role or product image role below. Product
              images are selected from verified recovery preparation, not from
              this editor.
            </p>
          </div>
          {!draft.shopBrandMediaRole && !draft.commonLayout && (
            <TemplateHeaderEditor
              nodes={draft.header}
              issues={forField("header")}
              variables={eligibleHeaderVariables(draft)}
              helpText="Meta text headers allow one short text variable (including brand names), with a maximum of 60 characters."
              onChange={(header) =>
                onChange({
                  ...draft,
                  header: header.filter(
                    (node): node is ContentNode => node.type !== "slot",
                  ),
                })
              }
            />
          )}
          {draft.commonLayout && !draft.shopBrandMediaRole && (
            <p className="text-xs text-slate-600">
              The common layout already supplies shop identity in the body. TEXT
              fallback has no separate header.
            </p>
          )}
          {draft.commonLayout && draft.header.length > 0 && (
            <button
              type="button"
              className="text-sm underline"
              onClick={() => onChange({ ...draft, header: [] })}
            >
              Remove old text header
            </button>
          )}
          {media && (
            <ShopBrandMediaHeaderSection
              controller={media}
              selectedRole={draft.shopBrandMediaRole}
              allowCompositeImage={
                draft.promotionTarget !== "ALTERNATIVE_PRODUCT"
              }
              allowProductImage={
                !draft.commonLayout &&
                draft.offerType !== "NO_OFFER" &&
                draft.promotionTarget !== undefined
              }
              onSelect={(shopBrandMediaRole) =>
                onChange({
                  ...draft,
                  header: [],
                  shopBrandMediaRole,
                  shopIdentityInImage:
                    shopBrandMediaRole === "OUTREACH_COMPOSITE"
                      ? true
                      : undefined,
                  ...(shopBrandMediaRole === "OUTREACH_COMPOSITE" &&
                  !draft.footer.length
                    ? {
                        footer: [
                          { type: "text", value: DEFAULT_RECOVERY_OPT_OUT },
                        ],
                      }
                    : {}),
                })
              }
            />
          )}
          {forField("header").length > 0 && draft.shopBrandMediaRole && (
            <p role="alert" className="text-sm text-amber-800">
              {forField("header")
                .map((issue) => issue.message)
                .join("; ")}
            </p>
          )}
          <p className="text-xs text-slate-600">
            To describe what a merchant sells, insert “What the shop sells
            (active store category)” in the body. The value comes from that
            shop’s active Moda taxonomy category at send time. Stores without an
            active category or an approved translation for the message language
            cannot use a template requiring this variable; keep a generic
            template available.
          </p>
          {draft.commonLayout && draft.stage === "INITIAL" && (
            <p className="text-xs text-slate-600">
              The common shop header already identifies the merchant. End the
              message body with a separate paragraph:{" "}
              {standaloneInitialReplyText("en", draft.promotionTarget)}
            </p>
          )}
          <TemplateBodyEditor
            nodes={draft.body}
            issues={forField("body")}
            variables={eligibleVariables(draft)}
            onChange={(body) =>
              onChange({
                ...draft,
                body: body.filter(
                  (node): node is ContentNode => node.type !== "slot",
                ),
              })
            }
          />
          <TemplateFooterEditor
            nodes={draft.footer}
            issues={forField("footer")}
            helpText="Meta footers must be static: brand variables are supported in the header or body. Conversation wrapper footers may contain variables."
            onChange={(footer) =>
              onChange({
                ...draft,
                footer: footer.filter(
                  (node): node is TextNode => node.type === "text",
                ),
              })
            }
          />
          <TemplateButtonsEditor
            buttons={draft.buttons}
            allowProductUrl={draft.promotionTarget === "ALTERNATIVE_PRODUCT"}
            issues={forField("buttons")}
            onChange={(buttons) => onChange({ ...draft, buttons })}
          />
        </>
      ) : (
        <WrapperStructureEditor
          draft={draft}
          issues={issues}
          onChange={onChange}
        />
      )}
    </section>
  );
}
