import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OperationalIncidentResponse } from "../../src/components/admin/operational-incident-provider-response";

test("the incident renders captured HTML as text with its original contents", () => {
  const body =
    '<script>fixture()</script>\r\n<meta content="token=fixture-secret">';
  const html = renderToStaticMarkup(
    React.createElement(OperationalIncidentResponse, {
      response: {
        operation: "products.list",
        httpStatus: 202,
        contentType: "text/html",
        payload: { encoding: "utf8", body, truncated: false },
      },
      capturedAt: "2026-12-30 00:05:00 UTC",
    }),
  );
  assert.doesNotMatch(html, /<script>|<meta /);
  assert.match(html, /&lt;script&gt;fixture\(\)&lt;\/script&gt;\r\n/);
  assert.match(html, /token=fixture-secret/);
});
