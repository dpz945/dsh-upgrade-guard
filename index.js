import { API_PATH, createUpgradeGuard, handleApiRequest } from './lib/host.js'

export const inject = ['pluginManager']

export function apply(ctx) {
  const guard = createUpgradeGuard({
    pluginManager: ctx.pluginManager,
    env: process.env,
  })
  ctx.inject(['webServer'], (scope) => {
    scope.effect(
      () =>
        scope.webServer.register({
          kind: 'exact',
          path: API_PATH,
          auth: 'required',
          handler: (request, response) => handleApiRequest(request, response, guard),
        }),
      'dsh-upgrade-guard: browser-authenticated API route',
    )
  })
}
