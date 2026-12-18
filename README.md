# nz-electricity-map

## Backend

Running locally:

```
cd app
npm run dev

```

The app uses the production API by default. To use another, such as a local copy of [nz-electricity-stats-api](https://github.com/morganfrenchstagg/nz-electricity-stats-api) or a branch's preview deployment, set `VITE_API_BASE` to its `/v1` URL:

```
VITE_API_BASE=http://localhost:8787/v1 npm run dev
```

Or put it in `app/.env.local` (gitignored) to keep it set. A local `wrangler dev` starts with no dispatch data, so a branch's preview deployment, which reads the real data, is often more useful.

### Checks

CI runs these on every PR, and again before deploying `main`:

```
cd app
npm run lint
npm run format:check   # `npm run format` fixes it
npm run cpd            # fails over 1% duplicated code (see app/.jscpd.json)
npm run knip           # unused files, exports and dependencies (see app/knip.json)
npm test
npm run build          # type-checks too
```

### Embedded solar

The generation chart adds an estimate of embedded (rooftop and other undispatched, also called distributed) solar, as a fuel of its own, Embedded Solar (est.), from [nz-solar-stats-api](https://github.com/morganfrenchstagg/nz-solar-stats-api)'s `/solar-production/{date}`. It uses the production deployment by default. To use another, such as a local copy, set `VITE_SOLAR_API_BASE` to its root URL:

```
VITE_SOLAR_API_BASE=http://localhost:8787 npm run dev
```

The aggregate views (90d, 1y, 5y and All) take its daily, weekly, monthly and annual totals from `/solar-energy`, with quarters summed from months. The API is still backfilling them, so a period it has only some days for is charted from those.

The API 404s for a day or period it has no estimate for, so the app first checks how far its estimates reach (`/solar-energy`) and only asks for the past days and totals within that, e.g. none from before July 2015. Today's estimate is asked for without checking, from 2 minutes past midnight, once the API's first run of the day has stored it (see `solarHasDay` in `app/src/api.ts`). Its totals stop at yesterday, so the period so far adds today's `/solar-production` estimate, summed over each 5-minute interval up to now, as the dispatch totals are.

A view's data waits up to 2 seconds for its estimate (`SOLAR_WAIT_MS` in `app/src/hooks/useDistributedSolar.ts`), so the estimate is charted with the rest rather than a moment after it, e.g. when the dispatch data comes from the browser's cache. Meanwhile the last chart stays up. A slower estimate is added when it comes.

The substation panel's estimate, and its dashed line of the substation's demand with the estimate added back, are behind a feature flag for now. Add `substationSolar=true` to the URL's query to show them (see `app/src/featureFlags.ts`). The API estimates from satellite readings up to each day's `observedUntil`, and from the forecast after it, which at a single GXP is too rough to show. So on the 5-minute views the panel's lines stop at the newest reading. Before that, they only skip forecasts of some sun: each day's readings stop around sunset, and the night after is forecast as none. On the aggregate views, the period so far adds today's estimate only up to the newest reading too, and its tooltip says when that was.

### Power flow

The power flow page, `/flows`, shows an estimate of the flow along each transmission line at the newest interval on a map of its own, without the panels: each line thicker the more it carries, the HVDC too, with a chevron the way it's flowing. Hovering a line gives its MW, and where it's flowing from and to, with any others running close beside it, and the HVDC's flow where it's one of them. It's a hidden feature for now: nothing links to it, it's left out of the sitemap and search engines are asked not to index it. It links back to the home page's map, and clicking a station or the HVDC opens its page.

Nothing publishes the lines' flows, so they're estimated from what each substation puts into the grid or takes out of it (its generation less its load), with a DC power flow (`app/src/utils/lineFlows.ts`). The HVDC's flow comes out of the South Island at Benmore and goes into the North Island at Haywards, and each island's losses are spread over its load. The network is pieced together in the browser from the transmission lines' map data, which doesn't say what connects to what, from where the lines run near the substations and one another (`app/src/utils/gridNetwork.ts`). It leaves out the lines run open to steer the flow, the substations' transformers and the distributors' networks, so it's only a rough guide.

## Pages for search engines

The build writes a static page for each station, from the API's `/definitions` (see `app/build/pages.ts`): `/generator/<name>`, each generator's history at `/generator/<name>/historic`, `/substation/<name>`, `/hvdc` and `/pipeline`, as well as the home page, each with its own title, description, canonical link and structured data, and its facts as plain HTML inside `#root`, which the app replaces when it starts. It reads the definitions from the API repo's `src/data/generators.json` and `substations.json`, which `/definitions` serves as they are, because Cloudflare's bot protection blocks GitHub's runners from the API itself (with `VITE_API_BASE` set, from that API's `/definitions`). The build fails if it can't fetch them. It also writes `sitemap.xml`. `robots.txt`, `llms.txt`, the icons and the link preview image are in `app/public`.

Those pages also preload the data the app fetches first, so it downloads while the app's JS loads rather than once it runs (`appPreloads` in `app/build/pages.ts`): the API's `/definitions`, by a `<link rel="preload">`, and each NZ day of dispatch the view fetches from `/dispatch/:date`, by a script in the head: today's (about 350 KB compressed by the evening), and for the 3d view, which a station's page opens at, the 3 days before it too, as its 72 hours reach into them (see `dispatchDatesOf` in `app/src/hooks/useDispatchData.ts`). The app keeps today's up to date with `?since=`, a time of that day just before the newest intervals it holds, and fetches every other day again as its max-age runs out. The script leaves them out for a link to a past day or range (`?date=`, or `?from=` and `?to=`), which fetches its own days. The Analysis pages, which don't load the app, don't preload them. A preload must be the request the app makes, its URL (from `VITE_API_BASE` too) and CORS mode, or the browser downloads it twice, so change them with `fetchDefinitions` and `fetchDispatch` in `app/src/api.ts`, and the views each opens at with `readUrl` in `app/src/hooks/useUrlState.ts`.

Each page is also written as Markdown, for AI agents (see `app/build/markdown.ts`), at its path with `.md` on the end (`/index.md` for the home page), and linked from its head. Every page's Markdown also links `llms.txt` and the MCP server's and the API's docs (`AGENT_DATA` in `app/build/html.ts`, which the home page has in its HTML too), and a station's pages' say that its generation is there every 5 minutes and day by day, with the MCP tools' and API routes' calls that get it (`stationData` in `app/build/pages.ts`). A live station's page's Markdown has its generation so far today too, and the home page's the grid's by fuel, which the middleware fills in as it serves them, at the page's address or its `.md`, from the MCP server's `get_day_profile`, kept for a minute (see `app/edge/today.ts`). Until then, or if the API can't be reached, it says where to get it. A live station's page's HTML has it too, after its facts, in place of a comment the build leaves there (`todayHtmlPlaceholder`): the middleware sends the page up to it at once, so the browser starts on the app's scripts and styles, and the rest once the API answers, or without it after 2 seconds. The app replaces it as it starts, so it's for search engines and anything else that doesn't run the app. A request for the page itself whose `Accept` header prefers `text/markdown` gets the Markdown, with `Vary: Accept` and an estimate of its tokens in `X-Markdown-Tokens`, from a Pages Functions middleware (`functions/_middleware.ts`, which runs `app/edge/markdown.ts`). Browsers get the HTML. `frontend/_routes.json` runs the middleware for the pages' paths only, so their assets don't count towards Functions' requests. Add a new kind of page's path there. To try it locally, build and then run `npx wrangler pages dev frontend` from the repository's root, and `curl -H 'Accept: text/markdown'` a page.

The API serves the MCP server at `https://api.electricitymap.frenchsta.gg/mcp`, but its [server card](https://github.com/modelcontextprotocol/ext-server-card), which tells agents where it is, is on this site, at `/.well-known/mcp/server-card.json` (in `app/public`, with its headers in `frontend/_headers`). It repeats what the server says about itself, so update it when the API changes the server's name, version, address or capabilities (its `createMcpServer`). It has the spec's fields (`name`, `version`, `remotes`, …) and also `serverInfo`, `transport` and `capabilities`, from the spec's earlier draft, which scanners such as isitagentready.com still check for.

The site's [API catalog](https://www.rfc-editor.org/rfc/rfc9727), at `/.well-known/api-catalog`, lists the API, with its OpenAPI document (`/openapi.json`), docs (`/docs`), health check (`/ping`) and attribution (`/v1/attribution`), the solar API, with its OpenAPI document (`/openapi.json`) and docs (`/`), and the MCP server, with its server card, so agents can find them. It's in `app/public` too, as JSON in a file without an extension, so `frontend/_headers` sets its `Content-Type` (`application/linkset+json`) and the `Link` header the RFC asks for. The home page's `Link` header points at the catalog too, and at the OpenAPI document, the docs and `llms.txt`. Update both when the API moves any of those routes. Every page's head links `llms.txt` as well (`LLMS_TXT_LINK` in `app/build/html.ts`), and `robots.txt` names it in a comment, for agents that don't read the `Link` header.

Station, substation and HVDC pages also give their yearly generation, demand or flows, from the API's `/dispatch/aggregates/annual`, and a station's history its generation every month, from `/dispatch/aggregates/{year}/monthly` a year at a time. A decommissioned station's pages say the day it last generated (at least a MWh, as meters record a little now and then for years after), from the days of its last month with any, `/dispatch/aggregates/{year}/{month}`, and end its figures in that year. The build fetches them from the API's workers.dev address, outside the bot protection (with `VITE_API_BASE` set, from that API). There's also an Analysis section (`/analysis`), with pages about each fuel (`/analysis/fuel/hydro`), each operator with more than one station (`/analysis/operator/meridian-energy`), each island (`/analysis/island/north-island`) and the grid's renewable share (`/analysis/renewable-energy`). The grid panel links to it. Those are pages of their own, without the app, so search engines that run it still index their content (see `app/build/topics.ts`). The build fails if it can't fetch the yearly or monthly figures, as with the definitions, so a deploy never replaces the pages with ones that lack them.

The app opens a station's panel at its page, and writes a single station's page into the URL in place of `?node=`. A generator's history opens its panel at All, with its records under the chart (see `app/src/utils/generationRecords.ts`), and a generator shown at All is at its history's path. Opened at a generator's page or its history's, the map starts zoomed in on the station; picking a station on the map or in the panel keeps the zoom. A station added to the API has no page until the next deploy, which runs daily as well as on each push to main.

## Generators' areas

Zoomed in, the map shows the ground each generator covers, from [OpenStreetMap](https://www.openstreetmap.org/copyright) (`app/src/data/generatorAreas.json`, loaded apart from the app). `app/build/generatorAreas.ts` lists the OSM `power=plant` ways and relations each generator's site is mapped as, checked by hand, and writes the file from the [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API). A plant mapped as a site relation, which groups its parts rather than outlining it, gets the area around them: its dam, powerhouse and substation, or its turbines, out to their blades' tips. To pick up changes in OSM, or after adding a generator to the list (Node 22.18 or later):

```
cd app
npm run generator-areas
```

## Data

The map shows data from [EMI](https://www.emi.ea.govt.nz) provided by the Electricity Authority (New Zealand) and from [Transpower New Zealand](https://www.transpower.co.nz), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). It's aggregated and reshaped for the map, and neither licensor endorses this site. The app credits them in the panels' About this site modal and behind the map's ⓘ button (see `app/src/attribution.ts`).
