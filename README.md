# Pi LiteLLM Monthly Spend

Widget per [Pi](https://pi.dev/) che mostra la **spesa mensile dell’utente LiteLLM** in USD, dal primo giorno del mese a oggi (UTC). Include l’attività attribuita all’utente su tutte le sue chiavi, non solo sulla chiave usata per autenticarsi. Si aggiorna all’avvio, ogni 5 minuti e con `/vibecoding-spend`. Non invoca modelli e non sostituisce il footer di Pi.

## Installa e configura una volta sola

```sh
pi install git:github.com/GabrieleGhisleni/pi-litellm-monthly-spend
pi
```

Se hai già clonato il repository, puoi usare `pi install .` dalla cartella del pacchetto.

Al primo avvio interattivo, l’estensione ti chiede:

1. **Origine HTTPS di LiteLLM**, ad esempio `https://vibecoding.spaziodati.eu`. Non aggiungere `/v1`, percorsi o credenziali.
2. **Chiave API del gateway**, associata all’utente di cui vuoi vedere la spesa. Puoi incollarla: il valore non viene mostrato a schermo.

Dopo il salvataggio Pi riusa la configurazione senza chiedertela di nuovo e senza variabili d’ambiente. Se hai già Pi aperto, esegui `/reload` e poi `/vibecoding-spend setup`. Usa lo stesso comando per cambiare URL o ruotare la chiave.

La configurazione è salvata in `~/.pi/agent/vibecoding-spend.json` (o nella directory agente configurata in Pi). La chiave è **in chiaro sul disco**, in un file con permessi `0600`: non condividerlo né committarlo. Viene inviata solo al gateway configurato, senza seguire redirect. Per rimuovere la credenziale salvata, elimina il file a Pi chiuso.

Per provare l’estensione senza registrarla, usa `pi -e ./index.ts`; la configurazione resta comunque salvata se completi la procedura. Non servono dipendenze aggiuntive. Se installi il pacchetto, conserva la cartella nello stesso percorso: puoi verificare l’installazione con `pi list` o rimuoverla con `pi remove <percorso-del-pacchetto>`.

## Compatibilità con Pi Statusline

Il widget usa l’area sopra l’editor e non dipende dal footer. Con `@wierdbytes/pi-statusline` già installata, `pi -e ./index.ts` mostra il totale sopra Statusline anche dopo `/reload`. Se entrambi sono registrati come pacchetti, l’ordine delle due righe dipende dall’ordine di caricamento.

Per vedere anche le statistiche native della chat, apri `/statusline` → **Display** e disattiva **Hide pi footer**.

## Permessi e problemi comuni

- `GET /key/info` identifica il titolare della chiave.
- `GET /user/daily/activity/aggregated` legge il totale per quel `user_id`, senza filtro per chiave o modello.
- **401 / 403:** verifica che la chiave sia valida per il gateway selezionato e autorizzata a entrambe le letture. Una chiave limitata a `llm_api_routes` non basta.
- **Configurazione mancante o non leggibile:** riapri la procedura con `/vibecoding-spend setup`. In caso di errore il widget non mostra uno zero al posto di un importo non disponibile.
