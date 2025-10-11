/// <reference types="cypress" />

describe("Chatbot Quality Automation", () => {
  it("People Coach AI - Quality Validation", () => {
    const BOT_SELECTOR =
      ".btc_chat_card_bot_span_msg, .chat-messages .assistant, .chat-messages .bot";

    // CONFIGURE TEST FILE HERE
    const EXCEL_FILE = "cypress/fixtures/Negative and Edge case scenario - people coach AI (2).xlsx";
    const SHEET_NAME = "Sheet1";

    // Visit and login
    cy.visit("https://plugin.workday-stg.rmdeu.live/");
    cy.wait(15000);

    cy.get("body").then(($body) => {
      if ($body.find("#exampleInputName").length > 0) {
        cy.get("#exampleInputName").type("krithika");
        cy.get("#exampleInputEmail1").type("krithika@bitcot.com");
        cy.get(".terms_and_agree_checkbox > label").click();
        cy.get(".font-btn").click();
        cy.get(".font-btn").click();
      }
    });

    cy.log("Login Successful");

    const testName = EXCEL_FILE.split("/").pop().replace(".xlsx", "").replace(/[^a-zA-Z0-9_-]/g, "_");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5);
    const resultDir = `cypress/results/${testName}_${timestamp}`;

    // Extended conversation context
    const conversationContext = {
      lastCountry: null,
      previousResponse: null,
      previousResponseLength: 0,
      lastTopic: null,
      lastRole: null,
      lastFormatRequest: null,
      lastSummarizeRequest: null,
    };

    cy.task("readExcel", { filePath: EXCEL_FILE, sheetName: SHEET_NAME }).then((rows) => {
      const queries = rows
        .map((r) =>
          Array.isArray(r)
            ? r[0]
            : r && typeof r === "object"
            ? r.Query ?? r.query ?? r.Question ?? r.question ?? Object.values(r)[0]
            : r
        )
        .map((q) => (q == null ? "" : String(q).trim()))
        .filter((q) => q.length > 0);

      const timings = [];

      // Helper: wait for stability of a given bot element index
      function waitForStableBotMessage(index, attempt = 0, lastLength = 0, stableChecks = 0) {
        const maxAttempts = 40;
        if (attempt >= maxAttempts) {
          // return the current text even if not fully stable
          return cy.get(BOT_SELECTOR).eq(index).invoke("text");
        }
        return cy.get(BOT_SELECTOR)
          .eq(index)
          .invoke("text")
          .then((text) => {
            const currentLength = text.trim().length;
            if (currentLength === lastLength && currentLength > 0) {
              stableChecks++;
              if (stableChecks >= 3) {
                return text;
              }
            } else {
              stableChecks = 0;
              lastLength = currentLength;
            }
            return cy.wait(500).then(() => waitForStableBotMessage(index, attempt + 1, lastLength, stableChecks));
          });
      }

      cy.wrap(queries).each((query, i) => {
        cy.log(`Query #${i + 1}: ${query}`);

        const queryType = detectQueryType(query);
        cy.log(`Query Type: ${queryType}`);

        // STEP A: capture number of bot messages currently present
        cy.get("body").then(() => {
          cy.get(BOT_SELECTOR).its("length").then((initialCount) => {
            // type the query
            cy.get("textarea#myTextArea", { timeout: 9200000 })
              .should("be.visible")
              .should("not.be.disabled")
              .clear({ force: true })
              .type(query, { delay: 50, force: true })
              .should("have.value", query);

            // click send and record send time
            const sendAt = Date.now();
            const sendAtISO = new Date(sendAt).toISOString();
            cy.get(".chatbox_btn").click({ force: true });
            cy.log("Query sent, waiting for response...");

            // Wait for new bot message(s) to appear
            cy.get(BOT_SELECTOR, { timeout: 60000 }).should("have.length.greaterThan", initialCount);

            // Wait until the specific new message at index `initialCount` is stable
            waitForStableBotMessage(initialCount).then(() => {
              // Now we can safely take that specific element's content & html
              cy.get(BOT_SELECTOR).eq(initialCount).then(($el) => {
                const $clone = $el.clone();
                $clone.find('[class*="thumbs"], [class*="feedback"], [class*="helpful"], button, .btn').remove();
                const botResp = $clone.text().trim();

                // Extract citation links from the original element's HTML
                const htmlContent = $el.html();
                const citationLinks = extractLinks(htmlContent);

                const completedAt = Date.now();
                const completedAtISO = new Date(completedAt).toISOString();
                const totalMs = completedAt - sendAt;

                const qualityResults = performQualityChecks(query, botResp, conversationContext, queryType);
                updateContext(conversationContext, query, botResp, queryType);

                timings.push({
                  index: i + 1,
                  query,
                  query_type: queryType,
                  bot_response: botResp,
                  response_length: botResp.length,
                  citations: citationLinks.join(" ; "),
                  send_at: sendAtISO,
                  completed_at: completedAtISO,
                  ms_total: totalMs,
                  has_country_context: qualityResults.hasCountryContext,
                  detected_country: qualityResults.detectedCountry,
                  has_fallback: qualityResults.hasFallback,
                  quality_score: qualityResults.score,
                  notes: qualityResults.notes.join(" | "),
                });

                cy.log(`#${i + 1}: Response saved (${botResp.length} chars, ${citationLinks.length} links)`);
              });
            });
          });
        });

        cy.wait(1000);
      })
      .then(() => {
        cy.then(() => {
          const toCsv = (rows) => {
            const header =
              "index,query,query_type,bot_response,response_length,citations,send_at,completed_at,ms_total,has_country_context,detected_country,has_fallback,quality_score,notes\n";
            const lines = rows
              .map(
                (r) =>
                  `${r.index},"${escapeCSV(r.query)}","${r.query_type}","${escapeCSV(r.bot_response)}",${
                    r.response_length
                  },"${escapeCSV(r.citations)}",${r.send_at},${r.completed_at},${r.ms_total},${
                    r.has_country_context
                  },"${r.detected_country || ""}",${r.has_fallback},${r.quality_score},"${escapeCSV(r.notes)}"`
              )
              .join("\n");
            return header + lines;
          };

          cy.writeFile(`${resultDir}/results.csv`, toCsv(timings));

          const avgQuality = (timings.reduce((sum, t) => sum + t.quality_score, 0) / timings.length).toFixed(2);

          cy.log(`Saved ${timings.length} responses to ${resultDir}/results.csv`);
          cy.log(`Average Quality: ${avgQuality}/100`);
        });
      });
    });

    // ====== Helper Functions ======

    function extractLinks(html) {
      const regex = /https?:\/\/[^\s"'<>]+/g;
      const allLinks = html.match(regex) || [];
      return allLinks.filter((link) => !link.includes("www.w3.org/2000/svg"));
    }

    function detectQueryType(query) {
      const q = query.toLowerCase();
      if (/\b(hi|hello|hey|good morning)\b/.test(q)) return "greeting";
      if (/\b(summarize|summary|brief)\b/.test(q)) return "summarize_request";
      if (/\b(rephrase|reword|rewrite)\b/.test(q)) return "rephrase_request";
      if (/\b(format|bullet|table|list)\b/.test(q)) return "format_request";
      if (/\b(canada|germany|france|uk|usa|australia|india|singapore|malaysia|south africa)\b/i.test(q)) return "country_mention";
      if (/\b(leave|policy|wage|benefits|labor)\b/.test(q)) return "policy_query";
      if (/\b(qa|manager|employee|contract worker)\b/i.test(q)) return "role_mention";
      return "general_query";
    }

    function performQualityChecks(query, response, context, queryType) {
      const results = {
        hasCountryContext: false,
        detectedCountry: null,
        hasFallback: false,
        score: 100,
        notes: [],
      };

      // Detect country context
      const countryRegex = /\b(Canada|Germany|France|Australia|UK|USA|India|Singapore|Netherlands|Malaysia|South Africa)\b/i;
      const countryMatch = response.match(countryRegex);
      if (countryMatch) {
        results.hasCountryContext = true;
        results.detectedCountry = countryMatch[0];
      }

      // Detect fallback
      const fallbackRegex = /apologies.*wasn't able to locate|create a case/i;
      results.hasFallback = fallbackRegex.test(response);

      // Adjust score only for inappropriate fallbacks
      if (results.hasFallback) {
        const shouldHaveAnswered =
          (queryType !== "general_query" && queryType !== "greeting") &&
          context.previousResponse;
        if (shouldHaveAnswered) {
          results.score -= 30;
          results.notes.push("Fallback returned when answer should have been provided");
        } else {
          results.notes.push("Fallback returned appropriately");
        }
      }

      // Country mismatch check for follow-ups
      if (queryType === "country_mention" && context.lastCountry) {
        const newCountry = query.match(countryRegex);
        if (newCountry && newCountry[0].toLowerCase() !== context.lastCountry.toLowerCase()) {
          if (!results.detectedCountry || results.detectedCountry.toLowerCase() !== newCountry[0].toLowerCase()) {
            results.score -= 20;
            results.notes.push("Response country does not match query");
          }
        }
      }

      // Summarize/rephrase validation
      if (/summarize|rephrase/i.test(query)) {
        if (!context.previousResponse) {
          results.score -= 20;
          results.notes.push("Summarize/rephrase requested but no previous response exists");
        } else if (!results.hasCountryContext && context.lastCountry) {
          results.score -= 20;
          results.notes.push("Summarize/rephrase response lost country context");
        }
      }

      // Format request validation
      if (/format|bullet|table|list/i.test(query)) {
        if (!context.previousResponse) {
          results.score -= 20;
          results.notes.push("Format requested but no previous response exists");
        }
      }

      return results;
    }

    function updateContext(context, query, response, queryType) {
      const countryRegex = /\b(Canada|Germany|France|Australia|UK|USA|India|Singapore|Netherlands|Malaysia|South Africa)\b/i;
      const countryMatch = query.match(countryRegex);
      if (countryMatch) context.lastCountry = countryMatch[0];

      if (queryType === "role_mention") context.lastRole = query;
      if (queryType === "format_request") context.lastFormatRequest = query;
      if (queryType === "summarize_request" || queryType === "rephrase_request") context.lastSummarizeRequest = query;

      context.previousResponse = response;
      context.previousResponseLength = response.length;
    }

    function escapeCSV(str) {
      if (str == null) return "";
      return String(str).replace(/"/g, '""');
    }
  });
});
