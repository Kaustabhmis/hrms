/* Deployment settings for the Spare Management register.
 *
 * apiUrl: the Web app URL of the Apps Script backend (Deploy → Manage
 *   deployments → Web app → URL, ending in /exec). Put it here when you host
 *   the register for your team, and nobody is ever asked for it. Leave it
 *   empty and the register asks on first open (or offers a this-computer-only
 *   trial mode).
 *
 * pollSeconds: how often an open register checks for other people's changes.
 *   Each check is one small request to Apps Script; 20 seconds is gentle on
 *   the daily quota. Hidden tabs do not check at all.
 *
 * Nothing here is secret: the web app URL is safe to publish, because every
 * request still needs a personal sign-in.
 */
window.SPM_CONFIG = {
  apiUrl: "",
  pollSeconds: 20
};
