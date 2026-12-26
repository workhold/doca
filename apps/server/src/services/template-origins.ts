import { locales, type Locale } from "@doca/i18n";

// Published UUIDs in workhold/doca-templates 8f2cf6a. These identify the initial
// offline packs even before the first network check. New IDs come from each
// language's release manifest or an explicit offline selection.
const initial: Record<Locale, string[]> = {
  zh: [
    "752a12a6-2a66-4d19-90ef-b45481c23d35",
    "ae8514cb-80a1-4b03-98ee-57cd77e755b1",
    "14f8173c-8a53-45d8-9c2b-39bb232f4f44",
    "f0e3c22d-07bf-464c-ab97-78cfae72d50d",
    "e2b48c65-e437-4524-8cc5-063545de11b8",
  ],
  en: [
    "5e8a7b0c-bba3-403b-a2be-030155479956",
    "c778d153-b03c-42da-84aa-f1b0948cfa37",
    "1a1567e3-bc25-4dd9-a01c-f794a4c07238",
    "cd36e02b-ad30-4a7e-bf0d-cb5bd46743c4",
    "9a429c8b-f5e2-4910-b178-a1d07dabe27a",
  ],
  "zh-Hant": [
    "92968649-9bfe-4517-8739-df0e44b1fd98",
    "70cb1663-d025-4b88-8f44-3bb17875d669",
    "6d76d78f-e8aa-4b73-ab7f-a23245ab8d4f",
    "8b80d2fa-8d6f-46b9-bf95-348fc189f8bd",
    "8f7e6c68-8c5c-41bc-ab3d-05a84d9cc7ee",
  ],
  ja: [
    "0a1085f3-b651-4851-bc88-e130b2b9358b",
    "f828bc92-1cd5-43d1-be65-994b6becf549",
    "9590f9e0-9ce3-4155-9e42-995d8970ea2a",
    "d4d95f68-dfa6-4d6a-9380-af1166c31a40",
    "a79d4c4f-81bb-40a1-b914-c7c2f2530d7f",
  ],
  fr: [
    "1553f03e-7059-40de-b663-686840b9ae2e",
    "e5317bd7-3e02-499d-8352-017e0b7f1e65",
    "5ba80e3e-bc9d-4be7-a332-ea3b91259cdd",
    "85c439e5-582d-4e72-a91d-b47ee6885b87",
    "d02fa588-935c-4b07-9787-1c505f2941e4",
  ],
  ko: [
    "27ea5597-c458-4ded-93cb-fb2c1a9f7bab",
    "daa4c27b-ac5d-43a6-b85c-a201ab93a417",
    "6116b244-58c5-4f72-a809-aeb401f927ad",
    "7448b20d-3c52-44ee-ab75-953c3b911210",
    "fbfb9a4d-8c8d-46a7-90b7-e34ad85cf068",
  ],
  es: [
    "9f942cf4-6e60-4cb4-9374-1321df8ecec8",
    "255ae547-fb08-49c7-9ef1-fe10d160aa28",
    "3b8051b5-7d26-49af-b7fb-705e9eb482e4",
    "527c29f8-c087-4553-a592-4bd477651e44",
    "ece87e5f-bd5d-4fa2-887e-b47d09c9fd92",
  ],
  ru: [
    "a795561d-d867-411a-bc2e-9c4b3e0b83bb",
    "8b8107ba-f50e-4c20-ab90-8a8ff36ec293",
    "4cefd435-e283-41ac-8eb4-e03269a8045d",
    "dff4a9ce-80f4-48af-bed2-098dbd4fb84d",
    "ffbb4d22-623c-45d7-b9fa-e6da981e3b25",
  ],
};
export const initialLanguages = new Map(
  locales.flatMap((locale) =>
    initial[locale].map((id) => [id, locale] as const),
  ),
);
