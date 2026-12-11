/* The API without Node: for the in-browser demo, which answers the app's requests in the page itself.
   Development tokens (devTokenAuth) are not here: they need node:crypto and are for the local server only. */
export { handleRequest, type ApiOptions, type ApiRequest, type ApiResponse } from './handler.ts';
export { bearerToken, type Authenticate, type Identity, type RequestHeaders } from './identity.ts';
