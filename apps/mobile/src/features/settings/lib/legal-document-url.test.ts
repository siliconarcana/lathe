import { describe, expect, it } from "vite-plus/test";

import { isLegalDocumentUrl } from "./legal-document-url";

describe("isLegalDocumentUrl", () => {
  it.each(["https://lathe.codes/privacy", "https://lathe.codes/terms/"])(
    "accepts a Lathe legal page: %s",
    (url) => {
      expect(isLegalDocumentUrl(url)).toBe(true);
    },
  );
  it.each(["https://example.com/legal"])(
    "rejects a URL outside the legal-document allowlist: %s",
    (url) => {
      expect(isLegalDocumentUrl(url)).toBe(false);
    },
  );
});
