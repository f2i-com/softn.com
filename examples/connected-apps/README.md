# Four apps that work together

Customers, Inventory, Invoicing and Appointments. Each has its own database. Invoicing and Appointments use the customers of the first app; Invoicing also uses the items of the second and tells both what it sold.

```
node examples/connected-apps/pack.mjs
```

writes four `.softn` files to `examples/connected-apps/dist`. In Runtime:

1. Open **Customers** and add one, with a phone number and a note.
2. Open **Inventory** and add an item.
3. Open **Invoicing**, press **Connect customers** and **Connect stock**, and allow both. The question names the fields: the phone number and the note are not among them.
4. Create an invoice. Customers then shows it under "What other apps told", and Inventory has fewer in stock.
5. Open **Connections** in the menu of either app to take it back.

Each folder has the app's page, its backend and, in `connections.json`, what it offers or uses. `shared/connect.js` is what you copy into an app of your own. How it works, and what an app that receives something must do, is in [Apps that use each other](../../docs/engineering/APP_CONNECTIONS.md).
