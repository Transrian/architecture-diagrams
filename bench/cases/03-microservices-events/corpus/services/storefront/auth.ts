// storefront: OIDC login against Quillmart ID (id.example), authorization code + PKCE.
import { Router } from 'express'
import { discovery, buildAuthorizationUrl, authorizationCodeGrant, randomPKCECodeVerifier, calculatePKCECodeChallenge } from 'openid-client'

const config = await discovery(new URL(process.env.OIDC_ISSUER!), 'storefront', process.env.OIDC_CLIENT_SECRET)
export const auth = Router()

// 1. The browser hits /login; we redirect it to id.example where the customer authenticates.
auth.get('/login', async (req, res) => {
  const verifier = randomPKCECodeVerifier()
  req.session.pkce = verifier
  const url = buildAuthorizationUrl(config, {
    redirect_uri: 'https://shop.quillmart.example/callback',
    scope: 'openid profile email orders',
    code_challenge: await calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  })
  res.redirect(url.href)
})

// 2. id.example redirects back with ?code=…; the storefront exchanges it for tokens
//    (server to server, POST https://id.example/oauth2/token).
auth.get('/callback', async (req, res) => {
  const tokens = await authorizationCodeGrant(config, new URL(req.originalUrl, 'https://shop.quillmart.example'), {
    pkceCodeVerifier: req.session.pkce,
  })
  req.session.accessToken = tokens.access_token
  req.session.idToken = tokens.id_token
  res.redirect('/account')
})

// 3. Later calls to order-service carry the access token.
export async function placeOrder(session: { accessToken: string }, cart: unknown) {
  const r = await fetch(`${process.env.ORDERS_URL}/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${session.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(cart),
  })
  return r.json()
}
