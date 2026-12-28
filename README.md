# Fytto

App web personale (PWA) con lo stile di Google Health: sonno, passi, calorie, attività sportive e mindfulness
da Google Health in sola lettura, più peso, massa grassa, ombelico, vita e braccio inseriti a mano.

## Metterla online

### 1. GitHub e Vercel

1. Crea su GitHub un repository **privato** e vuoto, poi carica il codice:
   ```
   git remote add origin https://github.com/UTENTE/fytto.git
   git push -u origin main
   ```
2. Su [vercel.com/new](https://vercel.com/new) importa il repository e premi **Deploy** senza cambiare le impostazioni.
   Il primo deploy segnala "Configurazione incompleta": è normale, mancano ancora le variabili.
3. In **Storage** crea un database **Neon** (regione Frankfurt) e collegalo al progetto, senza prefisso. Aggiunge da solo `DATABASE_URL`.
4. In **Settings > Domains** annota l'indirizzo di produzione, per esempio `fytto-xyz.vercel.app`.

### 2. Google Cloud

1. Sul telefono, l'app Google Health deve usare un account Google personale (Workspace non è supportato).
2. In [Google Cloud Console](https://console.cloud.google.com/apis/library/health.googleapis.com) crea un progetto e abilita **Google Health API**.
3. In *Google Auth Platform* scegli il tipo **Esterno** e, in *Audience*, aggiungi il tuo indirizzo fra gli utenti di test.
4. In *Data Access* aggiungi `openid`, `email` e gli scope elencati in `lib/google.js`.
5. In *Clients* crea un client **Web application** con questi URI di reindirizzamento:
   - `https://INDIRIZZO-DI-PRODUZIONE/oauth/callback`
   - `http://localhost:5173/oauth/callback` (facoltativo, per l'uso in locale)

### 3. Variabili su Vercel

In *Settings > Environment Variables*, ambiente **Production**:

| Nome | Valore |
|---|---|
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | dal client creato sopra |
| `ALLOWED_EMAIL` | l'unico indirizzo Google che può entrare |
| `SESSION_SECRET` | una stringa casuale: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |

### 4. Avvio

In **Deployments** apri il menu dell'ultimo deploy e scegli **Redeploy**: le variabili valgono solo per i deploy successivi.
Apri l'indirizzo, accedi, premi **Collega Google Health**. Sul telefono: menu di Chrome > *Installa app*.

Da qui in poi ogni `git push` su `main` ripubblica l'app. Le anteprime degli altri branch non permettono il login:
l'accesso funziona solo dall'indirizzo di produzione.

Finché il progetto Google è in stato *Testing*, il collegamento a Google Health scade ogni 7 giorni: basta premere *Ricollega*.
Le misure non ne risentono.

## Sul computer

Richiede Node 24.

```
npm install
npm start          # http://localhost:5173, senza login, dati in data/
npm test
npm run build:demo # demo autonoma in dist/
npm run import:measures # copia online le misure di data/measures.json, senza toccare i giorni già presenti
```

La demo con dati inventati è su `/?demo`.

## Sicurezza

- Entra solo `ALLOWED_EMAIL`. La sessione dura 30 giorni, in un cookie cifrato.
- Il token di Google è cifrato nel database con `SESSION_SECRET`. Cambiando il segreto si esce ovunque e va ricollegato Google Health.
- Le misure nel database non sono cifrate da Fytto: le protegge l'accesso all'account Neon/Vercel.
- I dati di Google Health vengono letti al momento e non sono salvati né nel database né sul telefono.

## Limiti dell'API

Il punteggio del sonno e gli obiettivi dell'app non sono esposti: il sonno mostra durata, fasi ed efficienza (sonno / tempo a letto),
gli obiettivi si impostano con *Modifica* e valgono per il singolo dispositivo.
La mindfulness usa la versione beta dell'API; i minuti sono la durata delle sessioni meno le pause.

## Struttura

- `api/index.js`: ingresso su Vercel; `scripts/local.js`: server locale
- `lib/handler.js`: rotte, login e controlli
- `lib/google.js`: OAuth e richieste a Google; `lib/store.js`: database o file; `lib/seal.js`: cifratura
- `public/`: interfaccia; `public/health.js` converte le risposte Google nel modello dell'app, `public/demo.js` le simula

Una nuova integrazione aggiunge un modulo che riempie quello stesso modello.
