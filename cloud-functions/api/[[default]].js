import { forwardApiRequest } from './_proxy.js';

export default async function onRequest(context) {
  return forwardApiRequest(context);
}
