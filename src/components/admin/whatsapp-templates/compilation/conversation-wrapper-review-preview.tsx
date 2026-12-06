import type {
  TemplatePreviewDTO,
  WrapperAudience,
} from "@/lib/admin/whatsapp-templates/authoring/types";
import { TemplateReadOnlyPreview } from "../authoring/template-read-only-preview";

export function ConversationWrapperReviewPreview({
  preview,
  languageTag,
  audience,
}: {
  preview: TemplatePreviewDTO;
  languageTag: string;
  audience?: WrapperAudience;
}) {
  return (
    <div aria-label={`${languageTag} conversation wrapper preview`}>
      <TemplateReadOnlyPreview
        preview={preview}
        title={`${languageTag} — conversation wrapper`}
        localeLanguageTag={languageTag}
      />
      <p className="mt-2 text-xs text-slate-600">
        {audience === "ROUTER"
          ? "The router fills the response slot when it builds the clarification message. This review covers the wrapper text around that slot."
          : "The response slot, optional product image and checkout-aware conditional are structural, not translated content."}
      </p>
    </div>
  );
}
