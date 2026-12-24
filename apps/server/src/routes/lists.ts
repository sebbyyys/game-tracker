import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ART_KINDS, LIST_VIEWS, STATUSES } from "@gt/core";
import { sourceOf, type AppEnv } from "../http/context.ts";
import { ArtPrefsModel, IdParam, IsoDate, errorResponses, json, mutation } from "../http/schemas.ts";
import {
  addListGames,
  bestOf,
  createList,
  deleteList,
  getList,
  listLists,
  removeListGame,
  removeListGames,
  reorderListGames,
  reorderLists,
  setListView,
  updateList,
  updateListEntry,
} from "../services/index.ts";

const TAG = "Lists";

const ListGameModel = z
  .object({
    id: z.number().int(),
    title: z.string(),
    status: z.enum(STATUSES),
    owned: z.boolean().openapi({ description: "False for a wishlist game, which has the status backlog." }),
    releaseYear: z.number().int().nullable(),
    platform: z.string().nullable(),
    steamAppId: z.number().int().nullable(),
    artVersion: z.number().int(),
    artKinds: z.array(z.enum(ART_KINDS)),
    artPrefs: ArtPrefsModel.nullish(),
    score: z.number().int().nullable().openapi({ description: "Best completion score, or null." }),
  })
  .openapi("ListGame");

const summary = {
  id: z.number().int(),
  name: z.string(),
  note: z.string().nullable(),
  numbered: z.boolean(),
  view: z.enum(LIST_VIEWS).nullable().openapi({ description: "The view the list opens in; null is the plain list." }),
  createdAt: z.string(),
  updatedAt: z.string(),
  gameIds: z.array(z.number().int()).openapi({ description: "Every game on the list, in order. Deleted games are left out." }),
  covers: z.array(ListGameModel).openapi({ description: "The first four games." }),
};
const ListModel = z.object(summary).openapi("GameList");
const ListDetailModel = z.object({ ...summary, items: z.array(z.object({ game: ListGameModel, note: z.string().nullable() })) }).openapi("GameListDetail");

const BestModel = z
  .object({
    year: z.number().int().nullable(),
    genre: z.string().nullable(),
    items: z.array(z.object({ game: ListGameModel, score: z.number().int(), completedOn: IsoDate })),
    years: z.array(z.number().int()).openapi({ description: "Years with a scored finish, newest first." }),
    genres: z.array(z.string()).openapi({ description: "Genres of the scored games." }),
  })
  .openapi("BestOf");

const Name = z.string().min(1).max(120);
const Note = z.string().max(2000).nullable();
const GameIds = z.array(z.number().int().positive()).max(1000);
const body = <T extends z.ZodType>(schema: T) => ({ body: { content: { "application/json": { schema } }, required: true } });
const ItemParam = IdParam.extend({ gameId: z.coerce.number().int().positive().openapi({ param: { name: "gameId", in: "path" }, example: 1 }) });
const ok = { 200: json(mutation(ListDetailModel)), ...errorResponses };

export function registerListRoutes(app: OpenAPIHono<AppEnv>) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/lists",
      tags: [TAG],
      summary: "Your lists",
      description: "In your order, each with its game ids and the first four games for a card.",
      responses: { 200: json(z.array(ListModel)), 401: errorResponses[401] },
    }),
    async (c) => c.json(await listLists(c.get("deps").db), 200),
  );

  // Before /api/lists/{id}, so "best" isn't read as an id.
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/lists/best",
      tags: [TAG],
      summary: "Best of: your highest-scored games",
      description: "From your completion scores only. Each game once, with its best score among the finishes in `year` (or ever). Ties go to the newest finish; unscored games are left out. `genre` matches any genre stored for the game. Stores nothing.",
      request: {
        query: z.object({
          year: z.coerce.number().int().min(1970).max(9999).optional(),
          genre: z.string().max(100).optional(),
          limit: z.coerce.number().int().min(1).max(100).optional().openapi({ description: "Default 10" }),
        }),
      },
      responses: { 200: json(BestModel), 400: errorResponses[400], 401: errorResponses[401] },
    }),
    async (c) => c.json(await bestOf(c.get("deps").db, c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/lists/order",
      tags: [TAG],
      summary: "Reorder your lists",
      description: "`ids` is every list, in the new order. Undoable.",
      request: body(z.object({ ids: z.array(z.number().int().positive()).max(1000) }).openapi("ListOrder")),
      responses: { 200: json(mutation(z.array(ListModel))), ...errorResponses },
    }),
    async (c) => c.json(await reorderLists(c.get("deps").db, c.req.valid("json").ids, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/lists",
      tags: [TAG],
      summary: "Make a list",
      description: "`gameIds` puts games on it straight away, in that order. Undoable.",
      request: body(z.object({ name: Name, note: Note.optional(), numbered: z.boolean().optional(), gameIds: GameIds.optional() }).openapi("ListCreate")),
      responses: ok,
    }),
    async (c) => c.json(await createList(c.get("deps").db, c.req.valid("json"), sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/lists/{id}",
      tags: [TAG],
      summary: "One list with its games",
      request: { params: IdParam },
      responses: { 200: json(ListDetailModel), 401: errorResponses[401], 404: errorResponses[404] },
    }),
    async (c) => c.json(await getList(c.get("deps").db, c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/lists/{id}",
      tags: [TAG],
      summary: "Rename a list, change its note or numbering",
      description: "Undoable.",
      request: { params: IdParam, ...body(z.object({ name: Name.optional(), note: Note.optional(), numbered: z.boolean().optional() }).openapi("ListUpdate")) },
      responses: ok,
    }),
    async (c) => c.json(await updateList(c.get("deps").db, c.req.valid("param").id, c.req.valid("json"), sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/lists/{id}/view",
      tags: [TAG],
      summary: "Choose the view a list opens in",
      description: "`view` is list, covers or details; null is list. A preference: it isn't logged and can't be undone.",
      request: { params: IdParam, ...body(z.object({ view: z.enum(LIST_VIEWS).nullable() }).openapi("ListViewChoice")) },
      responses: { 200: json(ListDetailModel), 400: errorResponses[400], 401: errorResponses[401], 404: errorResponses[404] },
    }),
    async (c) => c.json(await setListView(c.get("deps").db, c.req.valid("param").id, c.req.valid("json").view), 200),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/lists/{id}",
      tags: [TAG],
      summary: "Delete a list",
      description: "The games stay in the tracker. Undoable. Returns the list as it was.",
      request: { params: IdParam },
      responses: ok,
    }),
    async (c) => c.json(await deleteList(c.get("deps").db, c.req.valid("param").id, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/lists/{id}/games",
      tags: [TAG],
      summary: "Add games to a list",
      description: "One or several, at the end. Games already on the list are skipped; 409 if all of them are. Undoable.",
      request: { params: IdParam, ...body(z.object({ gameIds: GameIds.min(1) }).openapi("ListAddGames")) },
      responses: ok,
    }),
    async (c) => c.json(await addListGames(c.get("deps").db, c.req.valid("param").id, c.req.valid("json").gameIds, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/lists/{id}/games/remove",
      tags: [TAG],
      summary: "Take several games off a list",
      description: "One undoable change. Games that aren't on the list are skipped; 404 if none of them is. The games stay in the tracker.",
      request: { params: IdParam, ...body(z.object({ gameIds: GameIds.min(1) }).openapi("ListRemoveGames")) },
      responses: ok,
    }),
    async (c) => c.json(await removeListGames(c.get("deps").db, c.req.valid("param").id, c.req.valid("json").gameIds, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/lists/{id}/order",
      tags: [TAG],
      summary: "Reorder the games on a list",
      description: "`gameIds` is every game on the list, in the new order. Undoable.",
      request: { params: IdParam, ...body(z.object({ gameIds: z.array(z.number().int().positive()) }).openapi("ListGameOrder")) },
      responses: ok,
    }),
    async (c) => c.json(await reorderListGames(c.get("deps").db, c.req.valid("param").id, c.req.valid("json").gameIds, sourceOf(c.get("auth"))), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/lists/{id}/games/{gameId}",
      tags: [TAG],
      summary: "Change the note on one entry",
      description: "Undoable.",
      request: { params: ItemParam, ...body(z.object({ note: Note }).openapi("ListEntryUpdate")) },
      responses: ok,
    }),
    async (c) => {
      const { id, gameId } = c.req.valid("param");
      return c.json(await updateListEntry(c.get("deps").db, id, gameId, c.req.valid("json"), sourceOf(c.get("auth"))), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/lists/{id}/games/{gameId}",
      tags: [TAG],
      summary: "Take a game off a list",
      description: "The game stays in the tracker. Undoable.",
      request: { params: ItemParam },
      responses: ok,
    }),
    async (c) => {
      const { id, gameId } = c.req.valid("param");
      return c.json(await removeListGame(c.get("deps").db, id, gameId, sourceOf(c.get("auth"))), 200);
    },
  );
}
