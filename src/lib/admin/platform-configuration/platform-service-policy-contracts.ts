import { httpsUrl, withEnvironmentReference } from "./contract-fields";
import type { ConfigurationContract, FieldContract } from "./contract-types";

const model = (name: string, label: string): FieldContract => ({
  name,
  label,
  kind: "string",
  maxLength: 128,
  pattern: "model-id",
  description: "Required model identifier (up to 128 characters).",
});
const grafana = (name: string, label: string): FieldContract => ({
  name,
  label,
  kind: "nullable-https-url",
  maxLength: 2048,
  description:
    "Optional HTTPS URL without credentials, query parameters or fragments.",
});

export const SPEECH_TRANSCRIPTION_CONTRACT: ConfigurationContract = {
  key: "speech.transcription",
  title: "Speech transcription",
  kind: "policy",
  requiredRole: "SUPER_ADMIN",
  description:
    "Background speech provider and model selection; API keys are managed separately.",
  canReset: true,
  fields: [
    withEnvironmentReference(
      {
        name: "provider",
        label: "Provider",
        description: "Speech-to-text provider.",
        kind: "enum",
        options: ["groq", "openai"],
      },
      "WHATSAPP_TRANSCRIPTION_PROVIDER",
    ),
    withEnvironmentReference(
      model("groqModelId", "Groq model ID"),
      "GROQ_TRANSCRIPTION_MODEL",
    ),
    withEnvironmentReference(
      model("openaiModelId", "OpenAI model ID"),
      "OPENAI_TRANSCRIPTION_MODEL",
    ),
  ],
  defaults: {
    provider: "groq",
    groqModelId: "whisper-large-v3-turbo",
    openaiModelId: "gpt-4o-mini-transcribe",
  },
};

export const PLATFORM_SERVICE_POLICY_CONTRACTS: readonly ConfigurationContract[] =
  [
    {
      key: "admin.grafana",
      title: "Grafana navigation",
      kind: "policy",
      requiredRole: "SUPER_ADMIN",
      description:
        "Optional Admin navigation links only; telemetry exporters and credentials remain unchanged.",
      canReset: true,
      fields: [
        withEnvironmentReference(
          grafana("baseUrl", "Grafana base URL"),
          "GRAFANA_BASE_URL",
        ),
        withEnvironmentReference(
          grafana("logsUrl", "Logs URL"),
          "GRAFANA_LOGS_URL",
        ),
        withEnvironmentReference(
          grafana("metricsUrl", "Metrics URL"),
          "GRAFANA_METRICS_URL",
        ),
        withEnvironmentReference(
          grafana("tracesUrl", "Traces URL"),
          "GRAFANA_TRACES_URL",
        ),
        withEnvironmentReference(
          grafana("platformDashboardUrl", "Platform dashboard URL"),
          "GRAFANA_PLATFORM_DASHBOARD_URL",
        ),
      ],
      defaults: {
        baseUrl: null,
        logsUrl: null,
        metricsUrl: null,
        tracesUrl: null,
        platformDashboardUrl: null,
      },
    },
    {
      key: "omini.moderation",
      title: "OpenAI SDK moderation",
      kind: "policy",
      requiredRole: "SUPER_ADMIN",
      description: "OpenAI SDK moderation settings",
      canReset: true,
      fields: [
        withEnvironmentReference(
          httpsUrl(
            "baseUrl",
            "OpenAI moderation base URL",
            "Optional HTTPS base URL without credentials, query parameters or fragments.",
          ),
          "OPENAI_MODERATION_BASE_URL",
        ),
        withEnvironmentReference(
          model("modelId", "OpenAI SDK OpenAI Moderation model ID"),
          "OPENAI_MODERATION_MODEL_ID",
        ),
      ],
      defaults: {
        baseUrl: "https://api.openai.com/v1/moderations",
        modelId: "omni-moderation-latest",
      },
    },
    {
      key: "shopBrand.publicMedia",
      title: "ShopBrand public media",
      kind: "policy",
      requiredRole: "SUPER_ADMIN",
      description:
        "Public media origin and bucket configuration. These values do not enable or verify media delivery.",
      canReset: false,
      defaultsOnRead: true,
      fields: [
        {
          name: "publicOrigin",
          label: "Public origin",
          kind: "nullable-https-url",
          maxLength: 2048,
          description:
            "HTTPS origin only; paths, credentials, queries and fragments are not allowed.",
        },
        {
          name: "bucketName",
          label: "Bucket name",
          kind: "string",
          maxLength: 63,
          pattern: "bucket",
          description: "Lowercase bucket name (3 to 63 characters).",
        },
      ],
      defaults: {
        publicOrigin: "https://shop-brands.modainteract.com",
        bucketName: "moda-interact-shop-brands",
      },
      refine: (values) => {
        const origin = values.publicOrigin;
        if (typeof origin !== "string") return "Public origin is required.";
        return new URL(origin).pathname === "/"
          ? null
          : "Public origin must not include a path.";
      },
    },
  ];
