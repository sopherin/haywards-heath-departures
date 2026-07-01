/*
  Public app configuration.

  IMPORTANT: do not commit a private National Rail token here.
  Use the in-app Settings panel to store a token locally in your own browser,
  or point apiBase at a Huxley instance where the Darwin token is configured
  server-side.
*/
window.DEPARTURES_CONFIG = {
  apiBase: "https://huxley2.azurewebsites.net",
  accessToken: "",
  refreshSeconds: 60,
  timeWindowMinutes: 120,
  stationBoardRows: 50,
  enrichServices: true,
  routes: [
    {
      id: "hhe-ctk",
      from: "HHE",
      fromName: "Haywards Heath",
      to: "CTK",
      toName: "City Thameslink"
    },
    {
      id: "ctk-hhe",
      from: "CTK",
      fromName: "City Thameslink",
      to: "HHE",
      toName: "Haywards Heath"
    }
  ]
};
