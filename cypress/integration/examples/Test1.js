/// <reference types="cypress" />

describe("Chatbot Quality Automation", () => {
  it("People coach AI - Enhanced Quality Validation", () => {
    const BOT_SELECTOR =
      ".btc_chat_card_bot_span_msg, .chat-messages .assistant, .chat-messages .bot";
    const USER_SELECTOR = ".btc_chat_card_user";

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

    cy.log(" Login Successful");

    // Unique folder per run
    const testName = EXCEL_FILE.split("/").pop().replace(".xlsx", "").replace(/[^a-zA-Z0-9_-]/g, "_");
    const timestamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, -5);
    const resultDir = `cypress/results/${testName}_${timestamp}`;

    // Excel read
    cy.task("readExcel", {
      filePath: EXCEL_FILE,
      sheetName: SHEET_NAME,
    }).then((rows) => {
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
      const conversationContext = {
        lastCountry: null,
        lastTopic: null,
        previousResponse: null,
        previousResponseLength: 0,
      };
      let previousBotCount = 0;

      cy.wrap(queries).each((query, i) => {
        cy.log(` Query #${i + 1}: ${query}`);

        const queryType = detectQueryType(query);
        cy.log(` Query Type: ${queryType}`);

        cy.get("textarea#myTextArea", { timeout: 60000 })
          .should("be.visible")
          .should("not.be.disabled")
          .clear({ force: true })
          .type(query, { delay: 50, force: true })
          .should("have.value", query);

        const sendAt = Date.now();
        const sendAtISO = new Date(sendAt).toISOString();

        cy.get("body").then(($body) => {
          previousBotCount = $body.find(BOT_SELECTOR).length;
        });

        cy.get(".chatbox_btn").click({ force: true });
        cy.log(" Query sent, waiting for response...");

        let lastLength = 0;
        let stableChecks = 0;
        const maxChecks = 40;

        const checkStability = (checkNum) => {
          if (checkNum >= maxChecks) return;
          cy.get(BOT_SELECTOR)
            .last()
            .invoke("text")
            .then((text) => {
              const currentLength = text.trim().length;
              if (currentLength === lastLength && currentLength > 0) {
                stableChecks++;
                if (stableChecks >= 3) {
                  cy.log(` Response stabilized (${currentLength} chars)`);
                  return;
                }
              } else {
                stableChecks = 0;
                lastLength = currentLength;
              }
              cy.wait(500);
              checkStability(checkNum + 1);
            });
        };
        checkStability(0);

        cy.get(BOT_SELECTOR)
          .last()
          .then(($el) => {
            const $clone = $el.clone();
            $clone.find('[class*="thumbs"], [class*="feedback"], [class*="helpful"], button, .btn').remove();
            const botResp = $clone.text().trim();

            // Extract citation links with filtering
            const htmlContent = $el.html();
            const citationLinks = extractLinks(htmlContent);

            const completedAt = Date.now();
            const completedAtISO = new Date(completedAt).toISOString();
            const totalMs = completedAt - sendAt;

            const qualityResults = performQualityChecks(query, botResp, conversationContext, queryType);
            updateContext(conversationContext, query, botResp);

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
            });

            cy.log(` #${i + 1}: Response saved (${botResp.length} chars, ${citationLinks.length} links)`);
          });

        cy.wait(1000);
      })
      .then(() => {
        cy.then(() => {
          const toCsv = (rows) => {
            const header =
              "index,query,query_type,bot_response,response_length,citations,send_at,completed_at,ms_total,has_country_context,detected_country,has_fallback,quality_score\n";
            const lines = rows
              .map(
                (r) =>
                  `${r.index},"${escapeCSV(r.query)}","${r.query_type}","${escapeCSV(r.bot_response)}",${
                    r.response_length
                  },"${escapeCSV(r.citations)}",${r.send_at},${r.completed_at},${r.ms_total},${
                    r.has_country_context
                  },"${r.detected_country || ""}",${r.has_fallback},${r.quality_score}`
              )
              .join("\n");
            return header + lines;
          };

          cy.writeFile(`${resultDir}/results.csv`, toCsv(timings));

          const avgQuality = (
            timings.reduce((sum, t) => sum + t.quality_score, 0) / timings.length
          ).toFixed(2);

          cy.log(` Saved ${timings.length} responses to ${resultDir}/results.csv`);
          cy.log(` Average Quality: ${avgQuality}/100`);
        });
      });
    });

    // ====== Helper Functions ======

    function extractLinks(html) {
      const regex = /https?:\/\/[^\s"'<>]+/g;
      const allLinks = html.match(regex) || [];

      // Filter out unwanted SVG namespace links
      return allLinks.filter((link) => !link.includes("www.w3.org/2000/svg"));
    }

    function detectQueryType(query) {
      const q = query.toLowerCase();
      if (/\b(hi|hello|hey|good morning)\b/.test(q)) return "greeting";
      if (/\b(summarize|summary|brief)\b/.test(q)) return "summarize_request";
      if (/\b(rephrase|reword|rewrite)\b/.test(q)) return "rephrase_request";
      if (/\b(format|bullet|table|list)\b/.test(q)) return "format_request";
      if (/\b(canada|germany|france|uk|usa|australia|india|singapore)\b/i.test(q)) return "country_mention";
      if (/\b(leave|policy|wage|benefits|labor)\b/.test(q)) return "policy_query";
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

      if (/\b(Canada|Germany|France|Australia|UK|USA|India|Singapore|Netherlands|United Kingdom)\b/i.test(response)) {
        results.hasCountryContext = true;
        results.detectedCountry = RegExp.$1;
      }
      if (/apologies.*wasn't able to locate|create a case/i.test(response)) results.hasFallback = true;

      if (queryType === "country_mention" && context.lastCountry) {
        const newCountry = query.match(/\b(Canada|Germany|France|Australia|UK|USA|India|Singapore|Netherlands)\b/i);
        if (newCountry && newCountry[0].toLowerCase() !== context.lastCountry.toLowerCase()) {
          if (!results.detectedCountry || results.detectedCountry.toLowerCase() !== newCountry[0].toLowerCase()) {
            results.score -= 20;
          }
        }
      }

      return results;
    }

    function updateContext(context, query, response) {
      const countryMatch = query.match(/\b(Canada|Germany|France|Australia|UK|USA|India|Singapore|Netherlands|United Kingdom)\b/i);
      if (countryMatch) context.lastCountry = countryMatch[0];
      context.previousResponse = response;
      context.previousResponseLength = response.length;
    }

    function escapeCSV(str) {
      if (str == null) return "";
      return String(str).replace(/"/g, '""');
    }
  });
});
