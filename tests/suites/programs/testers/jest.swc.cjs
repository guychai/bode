module.exports = { ...require("./jest.config.cjs"), transform: { "\\.ts$": "@swc/jest" }, coverageProvider: "v8" };
