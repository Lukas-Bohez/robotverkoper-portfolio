import { Inject, Injectable } from '@nestjs/common'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { APP_CONFIG, type AppConfig } from '../config/app-config.js'

/** Verifies access tokens issued to the seller client for this API. */
@Injectable()
export class OidcService {
  private readonly keys: ReturnType<typeof createRemoteJWKSet> | null

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {
    this.keys = config.oidc ? createRemoteJWKSet(config.oidc.jwksUrl) : null
  }

  async verifyAccessToken(token: string) {
    if (!this.config.oidc || !this.keys) throw new Error('OIDC is not configured')
    const { issuer, audience, clientId } = this.config.oidc
    const { payload, protectedHeader } = await jwtVerify(token, this.keys, {
      algorithms: ['RS256'],
      issuer,
      audience,
      requiredClaims: ['sub', 'exp', 'iat'],
    })
    if (payload.typ !== 'Bearer' && protectedHeader.typ !== 'at+jwt') {
      throw new Error('Expected an access token')
    }
    if (payload.azp !== clientId || !payload.sub) throw new Error('Unexpected token client')
    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : undefined,
      emailVerified: payload.email_verified === true,
    }
  }
}
