/* OpenAPI 3.0 description of the Ariuss API, served at /api/openapi.json and rendered by Swagger UI at /api/docs. */
const ref = (n) => ({ $ref: `#/components/schemas/${n}` });
const json = (schema, description = "OK") => ({ description, content: { "application/json": { schema } } });
const body = (schema, required = true) => ({ required, content: { "application/json": { schema } } });
const idParam = (name = "id", type = "integer", description) => ({ name, in: "path", required: true, schema: { type }, description });
const q = (name, schema, description) => ({ name, in: "query", schema, description });
const E = { $ref: "#/components/responses/Error" };
const secured = [{ bearer: [] }];

const SOURCES = ["enquiry", "contact", "franchise"];
const STATUSES = ["new", "contacted", "quoted", "won", "lost"];
const STAGES = ["apply", "call", "site_visit", "agreement", "build", "launch"];

export default {
  openapi: "3.0.3",
  info: {
    title: "Ariuss API",
    version: "1.0.0",
    description:
      "Backend for the Ariuss website and admin panel.\n\n" +
      "- **Public** endpoints are called by the website (lead forms, catalogue).\n" +
      "- Everything else needs a token: call `POST /api/auth/login`, copy `token`, click **Authorize** and paste it.\n\n" +
      "Times are UTC strings `YYYY-MM-DD HH:MM:SS`. Endpoints that talk about \"today\" take `tz`, the viewer's offset from UTC in minutes (India = 330).",
  },
  servers: [{ url: "/" }],
  tags: [
    { name: "Public", description: "Used by the website. No auth." },
    { name: "Auth" },
    { name: "Dashboard" },
    { name: "Leads", description: "Enquiries, contact messages and franchise applications." },
    { name: "Products" },
    { name: "Categories" },
    { name: "Dealers", description: "\"Our Dealers\": open franchise outlets." },
    { name: "Media", description: "Photo uploads. Each image is resized to WebP (480/960/1600 px wide) and stored in the Neon bucket." },
    { name: "Hero slides", description: "Home page hero videos." },
    { name: "Settings", description: "Contact details, social links, hero headline." },
    { name: "Users", description: "Admin panel team accounts." },
  ],
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer", bearerFormat: "JWT" } },
    responses: { Error: json(ref("Error"), "Error") },
    schemas: {
      Error: { type: "object", properties: { error: { type: "string" } } },
      User: {
        type: "object",
        properties: { id: { type: "integer" }, name: { type: "string" }, email: { type: "string" }, role: { type: "string", enum: ["admin", "staff"] }, active: { type: "boolean" }, created_at: { type: "string" }, open_leads: { type: "integer" } },
      },
      Lead: {
        type: "object",
        properties: {
          id: { type: "integer" }, source: { type: "string", enum: SOURCES }, name: { type: "string" }, phone: { type: "string" }, email: { type: "string" },
          city: { type: "string" }, state: { type: "string" }, pincode: { type: "string" }, message: { type: "string" }, topic: { type: "string" },
          product: { type: "string" }, shop_size: { type: "string" }, page: { type: "string" },
          status: { type: "string", enum: STATUSES }, stage: { type: "string", enum: STAGES, nullable: true },
          assigned_to: { type: "integer", nullable: true }, assigned_name: { type: "string", nullable: true },
          follow_up_at: { type: "string", nullable: true, example: "2026-12-07 05:30:00" }, notes_count: { type: "integer" },
          created_at: { type: "string" }, updated_at: { type: "string" },
        },
      },
      LeadDetail: { allOf: [ref("Lead"), { type: "object", properties: { notes: { type: "array", items: ref("Note") } } }] },
      LeadUpdate: {
        type: "object",
        properties: {
          status: { type: "string", enum: STATUSES }, stage: { type: "string", enum: STAGES }, assigned_to: { type: "integer", nullable: true },
          follow_up_at: { type: "string", nullable: true }, name: { type: "string" }, phone: { type: "string" }, email: { type: "string" },
          city: { type: "string" }, state: { type: "string" }, message: { type: "string" },
        },
        example: { status: "contacted", assigned_to: 2, follow_up_at: "2026-12-07 05:30:00" },
      },
      Note: { type: "object", properties: { id: { type: "integer" }, lead_id: { type: "integer" }, user_id: { type: "integer" }, user_name: { type: "string" }, body: { type: "string" }, created_at: { type: "string" } } },
      PublicLead: {
        type: "object",
        required: ["name"],
        description: "Field names match the website's form inputs. Needs a phone (`phone`/`mobile`) or an email.",
        properties: {
          source: { type: "string", enum: SOURCES, default: "enquiry" }, name: { type: "string" }, code: { type: "string", example: "+91" },
          mobile: { type: "string" }, phone: { type: "string" }, email: { type: "string" }, city: { type: "string" }, state: { type: "string" },
          pincode: { type: "string" }, message: { type: "string" }, topic: { type: "string" }, product: { type: "string" },
          space: { type: "string", description: "Franchise shop size" }, page: { type: "string" },
          website: { type: "string", description: "Honeypot. Leave empty." },
        },
        example: { source: "enquiry", name: "Anjali Sharma", code: "+91", mobile: "9876543210", email: "anjali@example.com", pincode: "151001", city: "Bathinda", state: "Punjab", message: "Need a 36\" vanity with basin." },
      },
      Product: {
        type: "object",
        properties: {
          id: { type: "string", example: "arc-101" }, cat: { type: "string", example: "cp" }, series: { type: "string" }, name: { type: "string" }, code: { type: "string" },
          type: { type: "string", nullable: true }, material: { type: "string", nullable: true }, size: { type: "string" }, img: { type: "string" }, badge: { type: "string" },
          finishes: { type: "array", items: { type: "string" } }, features: { type: "array", items: { type: "string" } }, desc: { type: "string" },
          image: ref("Image"),
          published: { type: "boolean" }, sort: { type: "integer" }, created_at: { type: "string" }, updated_at: { type: "string" },
        },
      },
      Image: {
        type: "object", nullable: true, description: "An uploaded photo: use `srcset` for responsive <img> and `blur` as a placeholder while it loads.",
        properties: {
          url: { type: "string" }, srcset: { type: "object", nullable: true, additionalProperties: { type: "string" }, example: { 480: "https://…/x-480.webp", 960: "https://…/x-960.webp" } },
          width: { type: "integer", nullable: true }, height: { type: "integer", nullable: true }, blur: { type: "string", nullable: true, description: "Tiny base64 WebP" },
        },
      },
      Dealer: {
        type: "object",
        properties: {
          id: { type: "integer", readOnly: true }, name: { type: "string", example: "Ariuss Studio Bathinda" }, owner: { type: "string" }, phone: { type: "string" }, email: { type: "string" },
          address: { type: "string" }, city: { type: "string", example: "Bathinda" }, state: { type: "string", example: "Punjab" }, pincode: { type: "string" },
          map_url: { type: "string", description: "Google Maps link" }, photo: { type: "string", description: "URL from POST /api/media" }, photoImage: ref("Image"),
          opened_on: { type: "string", example: "2026-11-20" }, lead_id: { type: "integer", nullable: true, description: "Franchise application it came from" },
          active: { type: "boolean", description: "Shown on the website" },
        },
        required: ["name", "city"],
      },
      Media: {
        type: "object",
        properties: {
          id: { type: "integer" }, url: { type: "string", description: "Largest size. Save this in a product's `img` or a category's `hero`/`tile`." },
          srcset: { type: "object", additionalProperties: { type: "string" } }, width: { type: "integer" }, height: { type: "integer" }, bytes: { type: "integer" },
          blur: { type: "string" }, name: { type: "string" }, used_by: { type: "string", nullable: true, example: "product:arc-101" }, created_at: { type: "string" },
        },
      },
      ProductInput: {
        type: "object",
        required: ["name", "cat"],
        properties: {
          id: { type: "string", description: "Optional slug; made from code or name when left out." }, cat: { type: "string" }, series: { type: "string" }, name: { type: "string" },
          code: { type: "string" }, type: { type: "string" }, material: { type: "string" }, size: { type: "string" }, img: { type: "string" }, badge: { type: "string" },
          finishes: { type: "array", items: { type: "string" } }, features: { type: "array", items: { type: "string" } }, desc: { type: "string" },
          published: { type: "boolean" }, sort: { type: "integer" },
        },
        example: { cat: "vanity", series: "Nova", name: "Nova 30\" PVC Vanity", code: "ARV-130", material: "PVC", finishes: ["White", "Walnut"], size: "30 x 18 in", features: ["Soft-close"], desc: "", published: true },
      },
      Category: {
        type: "object",
        properties: {
          key: { type: "string", example: "vanity", description: "Made from the name when creating" }, name: { type: "string" }, short: { type: "string" }, tagline: { type: "string" }, intro: { type: "string" },
          hero: { type: "string" }, tile: { type: "string" }, specs: { type: "array", items: { type: "array", items: { type: "string" }, minItems: 2, maxItems: 2 } },
          filterKey: { type: "string", enum: ["type", "material"] }, filterLabel: { type: "string", example: "Type" },
          options: { type: "array", items: { type: "string" }, example: ["Faucets", "Showers", "Accessories"], description: "Choices for the product filter" },
          sort: { type: "integer" }, products: { type: "integer", readOnly: true }, heroImage: ref("Image"), tileImage: ref("Image"),
        },
        example: { name: "Bath Tubs", short: "Tubs", tagline: "Soak in style", filterKey: "type", filterLabel: "Type", options: ["Freestanding", "Built-in"] },
      },
      Slide: { type: "object", properties: { id: { type: "integer" }, video: { type: "string", nullable: true }, poster: { type: "string" }, alt: { type: "string" }, sort: { type: "integer" }, active: { type: "boolean" } } },
      Settings: {
        type: "object",
        additionalProperties: { type: "string" },
        example: { brand: "Ariuss", heroTitle: "Crafted to last.", phone: "+91 98765 43210", whatsapp: "919876543210", email: "info@ariuss.in", dealerEmail: "franchise@ariuss.in", address: "Bathinda, Punjab", hours: "Mon – Sat · 10:00 – 19:00", instagram: "#", facebook: "#", youtube: "#", linkedin: "#", dealersPage: "on" },
      },
      Dashboard: {
        type: "object",
        properties: {
          leads: { type: "object", properties: { week: { type: "integer" }, prevWeek: { type: "integer" }, today: { type: "integer" }, series: { type: "array", items: { type: "object", properties: { date: { type: "string" }, count: { type: "integer" } } } } } },
          open: { type: "object", properties: { total: { type: "integer" }, new: { type: "integer" }, unassigned: { type: "integer" }, overdue: { type: "integer" } } },
          franchise: { type: "object", properties: { total: { type: "integer" }, byStage: { type: "array", items: { type: "object" } } } },
          products: { type: "object", properties: { live: { type: "integer" }, total: { type: "integer" } } },
          conversion: { type: "object", properties: { won: { type: "integer" }, closed: { type: "integer" }, rate: { type: "number" } } },
          bySource: { type: "array", items: { type: "object" } }, byStatus: { type: "array", items: { type: "object" } }, topCities: { type: "array", items: { type: "object" } },
          team: { type: "array", items: ref("User") }, followUps: { type: "array", items: ref("Lead") }, nextUp: { type: "array", items: ref("Lead") }, recent: { type: "array", items: ref("Lead") },
        },
      },
    },
  },
  paths: {
    /* ---------- public ---------- */
    "/api/public/leads": {
      post: { tags: ["Public"], summary: "Submit a website form (enquiry, contact or franchise)", requestBody: body(ref("PublicLead")), responses: { 201: json({ type: "object", properties: { ok: { type: "boolean" }, id: { type: "integer" } } }, "Created"), 400: E, 429: E } },
    },
    "/api/public/catalog": {
      get: { tags: ["Public"], summary: "Settings, categories, published products and hero slides, shaped like the site's data.js", responses: { 200: json({ type: "object" }) } },
    },
    "/api/public/products": {
      get: { tags: ["Public"], summary: "Published products", parameters: [q("cat", { type: "string" })], responses: { 200: json({ type: "array", items: ref("Product") }) } },
    },
    "/api/health": { get: { tags: ["Public"], summary: "Health check", responses: { 200: json({ type: "object" }) } } },

    /* ---------- auth ---------- */
    "/api/auth/login": {
      post: {
        tags: ["Auth"], summary: "Sign in and get a JWT",
        requestBody: body({ type: "object", required: ["email", "password"], properties: { email: { type: "string" }, password: { type: "string", format: "password" } } }),
        responses: { 200: json({ type: "object", properties: { token: { type: "string" }, user: ref("User") } }), 401: E },
      },
    },
    "/api/auth/me": { get: { tags: ["Auth"], summary: "Current user", security: secured, responses: { 200: json(ref("User")), 401: E } } },
    "/api/auth/password": {
      put: { tags: ["Auth"], summary: "Change your password", security: secured, requestBody: body({ type: "object", properties: { current: { type: "string" }, next: { type: "string", minLength: 8 } } }), responses: { 200: json({ type: "object" }), 400: E } },
    },

    /* ---------- dashboard ---------- */
    "/api/dashboard": {
      get: { tags: ["Dashboard"], summary: "Everything the dashboard shows", security: secured, parameters: [q("tz", { type: "integer", example: 330 }, "Viewer's UTC offset in minutes")], responses: { 200: json(ref("Dashboard")) } },
    },

    /* ---------- leads ---------- */
    "/api/leads": {
      get: {
        tags: ["Leads"], summary: "List leads", security: secured,
        parameters: [
          q("source", { type: "string", enum: SOURCES }), q("status", { type: "string" }, "One status or several, comma separated"), q("stage", { type: "string", enum: STAGES }),
          q("assigned", { type: "string" }, "User id, or `none`"), q("q", { type: "string" }, "Search name, phone, email, city, message, product"),
          q("from", { type: "string" }, "created_at >= (UTC)"), q("to", { type: "string" }, "created_at < (UTC)"),
          q("due", { type: "string", enum: ["today", "overdue"] }, "Follow-up filter"), q("tz", { type: "integer" }),
          q("sort", { type: "string", enum: ["newest", "oldest", "follow_up", "name"] }), q("page", { type: "integer", default: 1 }), q("limit", { type: "integer", default: 50, maximum: 500 }),
        ],
        responses: { 200: json({ type: "object", properties: { items: { type: "array", items: ref("Lead") }, total: { type: "integer" }, page: { type: "integer" }, limit: { type: "integer" } } }) },
      },
    },
    "/api/leads/export.csv": { get: { tags: ["Leads"], summary: "Download every lead as CSV", security: secured, responses: { 200: { description: "CSV file", content: { "text/csv": { schema: { type: "string" } } } } } } },
    "/api/leads/{id}": {
      parameters: [idParam()],
      get: { tags: ["Leads"], summary: "Lead with its notes", security: secured, responses: { 200: json(ref("LeadDetail")), 404: E } },
      patch: { tags: ["Leads"], summary: "Update status, stage, owner, follow-up or details", description: "Status and stage changes are logged as notes.", security: secured, requestBody: body(ref("LeadUpdate")), responses: { 200: json(ref("Lead")), 400: E, 404: E } },
      delete: { tags: ["Leads"], summary: "Delete a lead", security: secured, responses: { 204: { description: "Deleted" }, 404: E } },
    },
    "/api/leads/{id}/notes": {
      parameters: [idParam()],
      post: { tags: ["Leads"], summary: "Add a note", security: secured, requestBody: body({ type: "object", required: ["body"], properties: { body: { type: "string" } } }), responses: { 201: json(ref("Note"), "Created"), 400: E, 404: E } },
    },

    /* ---------- products ---------- */
    "/api/products": {
      get: { tags: ["Products"], summary: "List products (incl. unpublished)", security: secured, parameters: [q("cat", { type: "string" }), q("q", { type: "string" }), q("published", { type: "string", enum: ["true", "false"] })], responses: { 200: json({ type: "array", items: ref("Product") }) } },
      post: { tags: ["Products"], summary: "Create a product", security: secured, requestBody: body(ref("ProductInput")), responses: { 201: json(ref("Product"), "Created"), 400: E } },
    },
    "/api/products/{id}": {
      parameters: [idParam("id", "string")],
      get: { tags: ["Products"], summary: "Get a product", security: secured, responses: { 200: json(ref("Product")), 404: E } },
      put: { tags: ["Products"], summary: "Update a product", security: secured, requestBody: body(ref("ProductInput")), responses: { 200: json(ref("Product")), 404: E } },
      patch: { tags: ["Products"], summary: "Partly update (e.g. `{\"published\": false}`)", security: secured, requestBody: body({ type: "object" }), responses: { 200: json(ref("Product")), 404: E } },
      delete: { tags: ["Products"], summary: "Delete a product", security: secured, responses: { 204: { description: "Deleted" }, 404: E } },
    },

    /* ---------- categories ---------- */
    "/api/categories": {
      get: { tags: ["Categories"], summary: "List categories with product counts", security: secured, responses: { 200: json({ type: "array", items: ref("Category") }) } },
      post: { tags: ["Categories"], summary: "Create a category", security: secured, requestBody: body(ref("Category")), responses: { 201: json(ref("Category"), "Created"), 400: E } },
    },
    "/api/categories/{key}": {
      parameters: [idParam("key", "string")],
      put: { tags: ["Categories"], summary: "Update a category's copy, filter options and images", security: secured, requestBody: body(ref("Category")), responses: { 200: json(ref("Category")), 404: E } },
      delete: { tags: ["Categories"], summary: "Delete a category (only when it has no products)", security: secured, responses: { 204: { description: "Deleted" }, 404: E, 409: E } },
    },

    "/api/public/dealers": { get: { tags: ["Public"], summary: "The website's Our Dealers page: whether it's switched on, and the outlets shown", description: "Switch the page on/off with `PUT /api/settings {\"dealersPage\": \"on\"|\"off\"}`.", responses: { 200: json({ type: "object", properties: { enabled: { type: "boolean" }, dealers: { type: "array", items: ref("Dealer") } } }) } } },

    /* ---------- dealers ---------- */
    "/api/dealers": {
      get: { tags: ["Dealers"], summary: "All dealers", security: secured, responses: { 200: json({ type: "array", items: ref("Dealer") }) } },
      post: { tags: ["Dealers"], summary: "Add a dealer", security: secured, requestBody: body(ref("Dealer")), responses: { 201: json(ref("Dealer"), "Created"), 400: E } },
    },
    "/api/dealers/{id}": {
      parameters: [idParam()],
      get: { tags: ["Dealers"], summary: "Get a dealer", security: secured, responses: { 200: json(ref("Dealer")), 404: E } },
      put: { tags: ["Dealers"], summary: "Update a dealer", security: secured, requestBody: body(ref("Dealer")), responses: { 200: json(ref("Dealer")), 400: E, 404: E } },
      delete: { tags: ["Dealers"], summary: "Remove a dealer", security: secured, responses: { 204: { description: "Deleted" }, 404: E } },
    },

    /* ---------- live updates ---------- */
    "/api/events": {
      get: {
        tags: ["Leads"], summary: "Live updates (Server-Sent Events)",
        description: "Keep this open with `new EventSource('/api/events?token=JWT')`. Sends `event: lead` with `{action: created|updated|deleted|note, id, …}` whenever a lead changes, so the admin panel can refresh instantly.",
        parameters: [q("token", { type: "string" }, "JWT (EventSource can't send an Authorization header)")],
        responses: { 200: { description: "text/event-stream", content: { "text/event-stream": { schema: { type: "string" } } } }, 401: E },
      },
    },

    /* ---------- media ---------- */
    "/api/media": {
      get: { tags: ["Media"], summary: "Recent uploads", security: secured, responses: { 200: json({ type: "array", items: ref("Media") }) } },
      post: {
        tags: ["Media"], summary: "Upload a photo (JPG, PNG, WebP, AVIF; up to 15 MB)", security: secured,
        requestBody: { required: true, content: { "multipart/form-data": { schema: { type: "object", required: ["file"], properties: { file: { type: "string", format: "binary" } } } } } },
        responses: { 201: json(ref("Media"), "Uploaded"), 400: E, 413: E, 502: E, 503: E },
      },
    },
    "/api/media/{id}": {
      parameters: [idParam()],
      delete: { tags: ["Media"], summary: "Delete an unused upload", security: secured, responses: { 204: { description: "Deleted" }, 404: E, 409: E } },
    },

    /* ---------- hero slides ---------- */
    "/api/hero-slides": {
      get: { tags: ["Hero slides"], summary: "List slides", security: secured, responses: { 200: json({ type: "array", items: ref("Slide") }) } },
      post: { tags: ["Hero slides"], summary: "Add a slide", security: secured, requestBody: body(ref("Slide")), responses: { 201: json(ref("Slide"), "Created"), 400: E } },
    },
    "/api/hero-slides/order": {
      put: { tags: ["Hero slides"], summary: "Reorder slides", security: secured, requestBody: body({ type: "object", properties: { ids: { type: "array", items: { type: "integer" } } } }), responses: { 200: json({ type: "array", items: ref("Slide") }) } },
    },
    "/api/hero-slides/{id}": {
      parameters: [idParam()],
      put: { tags: ["Hero slides"], summary: "Update a slide", security: secured, requestBody: body(ref("Slide")), responses: { 200: json(ref("Slide")), 404: E } },
      delete: { tags: ["Hero slides"], summary: "Delete a slide", security: secured, responses: { 204: { description: "Deleted" }, 404: E } },
    },

    /* ---------- settings ---------- */
    "/api/settings": {
      get: { tags: ["Settings"], summary: "Site settings", security: secured, responses: { 200: json(ref("Settings")) } },
      put: { tags: ["Settings"], summary: "Update site settings", security: secured, requestBody: body(ref("Settings")), responses: { 200: json(ref("Settings")) } },
    },

    /* ---------- users ---------- */
    "/api/users": {
      get: { tags: ["Users"], summary: "Team members", security: secured, responses: { 200: json({ type: "array", items: ref("User") }) } },
      post: { tags: ["Users"], summary: "Add a team member (admin)", security: secured, requestBody: body({ type: "object", required: ["name", "email", "password"], properties: { name: { type: "string" }, email: { type: "string" }, password: { type: "string", minLength: 8 }, role: { type: "string", enum: ["admin", "staff"] } } }), responses: { 201: json(ref("User"), "Created"), 400: E, 403: E, 409: E } },
    },
    "/api/users/{id}": {
      parameters: [idParam()],
      put: { tags: ["Users"], summary: "Edit a team member (admin)", security: secured, requestBody: body({ type: "object", properties: { name: { type: "string" }, email: { type: "string" }, role: { type: "string", enum: ["admin", "staff"] }, active: { type: "boolean" }, password: { type: "string" } } }), responses: { 200: json(ref("User")), 400: E, 403: E, 404: E } },
      delete: { tags: ["Users"], summary: "Remove a team member (admin)", security: secured, responses: { 204: { description: "Deleted" }, 400: E, 403: E, 404: E } },
    },
  },
};
