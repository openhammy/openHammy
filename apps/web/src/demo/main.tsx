// The demo's entry (apps/web/demo.html): the app on an in-browser server of sample data, with a made-up
// trainer to ride. It has no server, account, service worker or network use; `npm run build:demo` builds it.
import { createRoot } from 'react-dom/client'
import { appPathname, basePath } from '../nav/base'
import { loadBundledCatalog } from '../library/bundledCatalog'
import { applyPlatform } from '../platform'
import { preloadScreenFor } from '../shell/screens'
import '../styles/screenStyles'
import '../styles/app.css'
import { prefixAppLinks } from './baseLinks'
import { createDemo } from './demoApp'
import { createDemoWorld } from './demoWorld'

applyPlatform(document, navigator)
preloadScreenFor(appPathname())

const container = document.getElementById('root')
if (container === null) throw new Error('demo.html has no #root element.')
const catalog = await loadBundledCatalog()
const world = await createDemoWorld(catalog)
createRoot(container).render(createDemo(world).element)
prefixAppLinks(document.body, basePath)
