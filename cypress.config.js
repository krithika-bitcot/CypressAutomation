const { defineConfig } = require("cypress");
const ExcelJS = require("exceljs");

module.exports = defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      // ExcelJS Task - Read Excel file
      on("task", {
        async readExcel({ filePath, sheetName }) {
          const workbook = new ExcelJS.Workbook();
          await workbook.xlsx.readFile(filePath);
          const worksheet = workbook.getWorksheet(sheetName);

          if (!worksheet) {
            throw new Error(`Sheet ${sheetName} not found in ${filePath}`);
          }

          const rows = [];
          worksheet.eachRow((row) => {
            rows.push(row.values.slice(1)); // skip empty index 0
          });

          return rows;
        },
      });

      // Chrome cache + GPU + remote debugging fix
      on("before:browser:launch", (browser = {}, launchOptions) => {
        if (browser.family === "chromium" && browser.name !== "electron") {
          launchOptions.args.push("--disable-gpu");
          launchOptions.args.push("--disable-software-rasterizer");
          launchOptions.args.push("--disable-dev-shm-usage");
          launchOptions.args.push("--no-sandbox");
          launchOptions.args.push("--disable-extensions");
          launchOptions.args.push("--disable-background-networking");
          launchOptions.args.push("--disable-default-apps");
          launchOptions.args.push("--disable-sync");
          launchOptions.args.push("--disable-translate");
          launchOptions.args.push("--remote-debugging-port=9222"); // fixed debugging port
           launchOptions.args.push("--disk-cache-size=1");
          launchOptions.args.push("--media-cache-size=1");
          
          // Use a custom cache directory with write permissions
          const path = require("path");
          const cacheDir = path.join(__dirname, ".cypress-cache");
          launchOptions.args.push(`--disk-cache-dir=${cacheDir}`);
        }
        return launchOptions;
      });

      return config;
    },

    // Cypress test configuration
    specPattern: "cypress/integration/examples/*.js",
    chromeWebSecurity: false,
    defaultCommandTimeout: 60000,
    retries: {
      runMode: 1,
      openMode: 0,
    },
  },

  component: {
    devServer: {
      framework: "react",
      bundler: "vite",
    },
  },
});
