# Designer

Tools by DM Energy, published with GitHub Pages at https://kotze9-11.github.io/designer/

- `db-board/`: DB Board Designer. Draws distribution board diagrams, checks them against SANS 10142-1 and reads boards from photos. Has sign-in and saved boards.
- `rope-access-rescue/`: Rope Access Rescue Planner. Builds IRATA-based rescue plans with drawings, methods, equipment lists and a site drawing. Uses the same sign-in.
- `invoices/`: My invoices. Quotes, invoices, payments, expenses and reports, private to each account. Uses the same sign-in and works offline. Needs `supabase/invoices.sql` run once.
- `order/`: Order page for DM Energy customers, opened with a private link made in My invoices. Needs `supabase/orders.sql` and the `orders` server function.
- `quiz/`: Fair Game. Family quiz for several phones. Uses a live Supabase channel, with no database tables to set up. Questions are in `quiz/questions.js`.
- `supabase/`: database setup and the `read-board` server function, shared by both tools.

See SETUP.md for the Supabase setup.
