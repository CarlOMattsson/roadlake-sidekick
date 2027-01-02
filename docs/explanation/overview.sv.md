# Så hänger delarna ihop

[English](overview.md)

<!-- description: Så hänger Sidekicks delar ihop: Claude och Android-appen, en server med en uppsättning regler och din PostgreSQL-databas som det som gäller. -->

Så hänger Sidekicks delar ihop: Claude och Android-appen på ena sidan, en server med en uppsättning regler i mitten och din PostgreSQL-databas som det som gäller.

```mermaid
flowchart LR
    accTitle: Så hänger Sidekicks delar ihop
    accDescr: Claude och Android-appen når en och samma Sidekick-backend, genom MCP-verktyg och companion-rutter. Båda anropar samma användningsfall, som läser och skriver PostgreSQL. Arbetare körs vid sidan av, och valfritt minne och påminnelser finns runt omkring.
    subgraph clients[Klienter]
        claude["Claude<br/>samtal + MCP-appar (rum)"]
        android["Android-appen<br/>samma React-rum + Idag-widget"]
        browser["Din webbläsare (valfritt)<br/>Arbete, Kontakter, uppgiftsgranskning"]
    end
    subgraph sidekick["Sidekick: en backend-image"]
        mcp["FastMCP-verktyg<br/>monterade i FastAPI"]
        companion["Companion-vägar<br/>/companion/v1"]
        web["Webbyta<br/>egen process och port, avstängd från början"]
        usecases["Delade användningsfall"]
        workers["Workers<br/>automation · minne · push · backup · ai"]
    end
    pg[("PostgreSQL<br/>poster, identitet, händelser")]
    hindsight["Hindsight (valfritt)<br/>härlett minne"]
    llm["Modelltjänst<br/>som du väljer"]
    ntfy["ntfy (valfritt)<br/>UnifiedPush"]

    claude -- "HTTPS + OAuth, eller lokal stdio" --> mcp
    android -- "parkopplad enhetsnyckel" --> companion
    browser -- "inloggad session" --> web
    web --> usecases
    mcp --> usecases
    companion --> usecases
    usecases --> pg
    workers --> pg
    usecases -. hämtar .-> hindsight
    workers -. lagrar .-> hindsight
    hindsight -.-> llm
    workers -. påminnelser .-> ntfy -.-> android
```

- **Claude är huvudgränssnittet.** Claude anropar ett kurerat urval MCP-verktyg. Rummen (Start, Arbete, Dagbok,
  Inköp, Kontakter, Kontroll och, när de är påslagna, Kommunikation och Bibliotek) är MCP-appar som Claude visar i en sandlåda och som bara når servern via värdens
  brygga. Se
  [MCP Apps as Sidekick's product frontend](architecture/mcp-apps.md) (engelska). Varje verktyg, med sina behörigheter och parametrar, finns i
  [referensen för MCP-verktygen](../reference/mcp/index.md) (engelska).
- **En backend, en uppsättning regler.** FastMCP är monterat i en FastAPI-app. MCP-verktygen och Android-appens
  companion-vägar anropar samma användningsfall, som äger behörighet, ägarfiltrering, versioner och
  idempotens. PostgreSQL har de auktoritativa posterna.
- **Android-appen** kör samma React-rum från paketerade filer och pratar med en stängd lista companion-vägar
  med en parkopplad enhetsnyckel som går att återkalla, inte med MCP-ändpunkten
  ([ADR-005](../decisions/adr/ADR-005-native-android-app.md)).
- **Webbytan** är valfri och avstängd från början. Den är en egen process som visar Arbete, Kontakter och uppgiftsgranskningen för en webbläsare på din egen dator eller ditt privata nät. Den har ingen chatt och betjänar varken `/mcp` eller companion-vägarna ([webbytan](../operate/web-workspace.sv.md), [ADR-019](../decisions/adr/ADR-019-optional-browser-workspace.md), på engelska).
- **Workers** är egna processer från samma image: automationsworkern gör förfallna återkommande processer till
  uppgifter, och de valfria minnes-, push-, backup- och ai-workers håller Hindsight i takt, levererar påminnelser
  efter commit, skriver krypterade ägarexporter och kör godkända AI-steg och automationskontrollen.
- **Minnet är härlett och går att bygga om.** Hindsight matas från dina poster, det som hämtas kontrolleras mot
  aktuellt läge i PostgreSQL och ger aldrig någon behörighet. Sidekick anropar en språkmodell bara i den valfria `ai`-workern (AI-steg du kör och
  automationskontrollen); Hindsight anropar den modelltjänst du konfigurerar för det.
