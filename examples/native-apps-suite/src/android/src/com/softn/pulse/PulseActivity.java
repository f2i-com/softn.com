package com.softn.pulse;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.CompoundButton;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

public class PulseActivity extends Activity {
    private PulseDbHelper db;
    private SharedPreferences prefs;
    private String activeTab = "habits";

    private TextView headerSummary;
    private TextView kpiHabits;
    private TextView kpiSpend;
    private ProgressBar habitProgress;
    private Button tabHabits;
    private Button tabSpend;
    private Button tabDb;
    private LinearLayout inputBar;
    private LinearLayout quickSpendBar;
    private EditText itemInput;
    private LinearLayout contentList;

    private static GradientDrawable roundedBox(int fillColor, int strokeColor, int strokeWidth, float radius) {
        GradientDrawable gd = new GradientDrawable();
        gd.setShape(GradientDrawable.RECTANGLE);
        gd.setColor(fillColor);
        gd.setCornerRadius(radius);
        if (strokeWidth > 0) {
            gd.setStroke(strokeWidth, strokeColor);
        }
        return gd;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        db = new PulseDbHelper(this);
        prefs = getSharedPreferences("pulse_prefs", Context.MODE_PRIVATE);
        activeTab = prefs.getString("tab", "habits");

        // Apply crisp Material-3 dark-slate rounded cards & strokes via GradientDrawable
        findViewById(R.id.hero_card).setBackground(roundedBox(0xFF132036, 0xFF233859, 1, 16f));
        findViewById(R.id.live_badge).setBackground(roundedBox(0xFF064E3B, 0xFF10B981, 1, 10f));
        findViewById(R.id.kpi_habits_card).setBackground(roundedBox(0xFF0C2926, 0xFF158062, 1, 12f));
        findViewById(R.id.kpi_spend_card).setBackground(roundedBox(0xFF10233B, 0xFF1E4E79, 1, 12f));
        findViewById(R.id.tab_shell).setBackground(roundedBox(0xFF162033, 0xFF26334A, 1, 14f));

        headerSummary = (TextView) findViewById(R.id.header_summary);
        kpiHabits = (TextView) findViewById(R.id.kpi_habits);
        kpiSpend = (TextView) findViewById(R.id.kpi_spend);
        habitProgress = (ProgressBar) findViewById(R.id.habit_progress);
        tabHabits = (Button) findViewById(R.id.tab_habits);
        tabSpend = (Button) findViewById(R.id.tab_spend);
        tabDb = (Button) findViewById(R.id.tab_db);
        inputBar = (LinearLayout) findViewById(R.id.input_bar);
        quickSpendBar = (LinearLayout) findViewById(R.id.quick_spend_bar);
        itemInput = (EditText) findViewById(R.id.item_input);
        contentList = (LinearLayout) findViewById(R.id.content_list);

        itemInput.setBackground(roundedBox(0xFF162033, 0xFF334155, 1, 12f));

        Button btnAdd = (Button) findViewById(R.id.btn_add);
        btnAdd.setBackground(roundedBox(0xFF10B981, 0xFF34D399, 1, 12f));

        Button btnCoffee = (Button) findViewById(R.id.btn_coffee);
        btnCoffee.setBackground(roundedBox(0xFF0C2A3E, 0xFF0EA5E9, 1, 10f));
        Button btnLunch = (Button) findViewById(R.id.btn_lunch);
        btnLunch.setBackground(roundedBox(0xFF22183B, 0xFF8B5CF6, 1, 10f));
        Button btnTransit = (Button) findViewById(R.id.btn_transit);
        btnTransit.setBackground(roundedBox(0xFF2F210A, 0xFFF59E0B, 1, 10f));

        tabHabits.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) { switchTab("habits"); }
        });
        tabSpend.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) { switchTab("spend"); }
        });
        tabDb.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) { switchTab("db"); }
        });

        btnAdd.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                String raw = itemInput.getText().toString().trim();
                if (raw.isEmpty()) return;
                if ("spend".equals(activeTab)) {
                    db.addExpense(raw, 12);
                } else {
                    db.addHabit(raw);
                }
                itemInput.setText("");
                render();
            }
        });

        btnCoffee.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) { db.addExpense("Flat White Coffee", 5); render(); }
        });
        btnLunch.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) { db.addExpense("Bento Lunch", 18); render(); }
        });
        btnTransit.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) { db.addExpense("Metro Rail", 6); render(); }
        });

        render();
    }

    private void switchTab(String next) {
        activeTab = next;
        prefs.edit().putString("tab", next).apply();
        render();
    }

    private void render() {
        int totalH = db.countHabits();
        int doneH = db.countDoneHabits();
        int pct = totalH > 0 ? (doneH * 100) / totalH : 0;
        int spend = db.totalSpend();

        headerSummary.setText(pct + "% daily target · " + db.countExpenses() + " expenses logged");
        kpiHabits.setText(doneH + " / " + totalH);
        kpiSpend.setText("$" + spend);
        habitProgress.setProgress(pct);

        boolean isHabits = "habits".equals(activeTab);
        boolean isSpend = "spend".equals(activeTab);
        boolean isDb = "db".equals(activeTab);

        tabHabits.setBackground(isHabits
            ? roundedBox(0xFF10B981, 0xFF34D399, 1, 10f)
            : roundedBox(0xFF1E293B, 0xFF283548, 1, 10f));
        tabHabits.setTextColor(isHabits ? 0xFFFFFFFF : 0xFF94A3B8);

        tabSpend.setBackground(isSpend
            ? roundedBox(0xFF2563EB, 0xFF60A5FA, 1, 10f)
            : roundedBox(0xFF1E293B, 0xFF283548, 1, 10f));
        tabSpend.setTextColor(isSpend ? 0xFFFFFFFF : 0xFF94A3B8);

        tabDb.setBackground(isDb
            ? roundedBox(0xFF7C3AED, 0xFFA78BFA, 1, 10f)
            : roundedBox(0xFF1E293B, 0xFF283548, 1, 10f));
        tabDb.setTextColor(isDb ? 0xFFFFFFFF : 0xFF94A3B8);

        inputBar.setVisibility(isDb ? View.GONE : View.VISIBLE);
        quickSpendBar.setVisibility(isSpend ? View.VISIBLE : View.GONE);
        itemInput.setHint(isSpend ? "Add custom expense ($12)..." : "Add a daily habit...");

        contentList.removeAllViews();
        if (isHabits) {
            renderHabits();
        } else if (isSpend) {
            renderExpenses();
        } else {
            renderDbStatus(totalH, doneH, spend);
        }
    }

    private void renderHabits() {
        Cursor c = db.queryHabits();
        while (c.moveToNext()) {
            final int id = c.getInt(0);
            String title = c.getString(1);
            int streak = c.getInt(2);
            boolean done = c.getInt(3) != 0;

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(52);
            row.setBackground(done
                ? roundedBox(0xFF0C2A25, 0xFF158062, 1, 14f)
                : roundedBox(0xFF162033, 0xFF26334A, 1, 14f));
            row.setPadding(10, 8, 12, 8);
            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                52
            );
            rowLp.setMargins(0, 0, 0, 8);
            row.setLayoutParams(rowLp);

            CheckBox cb = new CheckBox(this);
            cb.setChecked(done);
            cb.setText(title);
            cb.setTextSize(13.5f);
            cb.setTextColor(done ? 0xFFA7F3D0 : 0xFFF1F5F9);
            cb.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f));
            cb.setOnCheckedChangeListener(new CompoundButton.OnCheckedChangeListener() {
                @Override
                public void onCheckedChanged(CompoundButton buttonView, boolean isChecked) {
                    db.setHabitDone(id, isChecked);
                    render();
                }
            });
            row.addView(cb);

            TextView badge = new TextView(this);
            badge.setText(streak + "d");
            badge.setTextSize(11f);
            badge.setGravity(Gravity.CENTER);
            badge.setTextColor(done ? 0xFF6EE7B7 : 0xFF94A3B8);
            badge.setBackground(done
                ? roundedBox(0xFF064E3B, 0xFF10B981, 1, 11f)
                : roundedBox(0xFF1E293B, 0xFF334155, 1, 11f));
            badge.setPadding(9, 4, 9, 4);
            row.addView(badge);

            contentList.addView(row);
        }
        c.close();
    }

    private void renderExpenses() {
        Cursor c = db.queryExpenses();
        while (c.moveToNext()) {
            final int id = c.getInt(0);
            String label = c.getString(1);
            int amount = c.getInt(2);

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setMinimumHeight(52);
            row.setBackground(roundedBox(0xFF162033, 0xFF26334A, 1, 14f));
            row.setPadding(12, 8, 10, 8);
            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                52
            );
            rowLp.setMargins(0, 0, 0, 8);
            row.setLayoutParams(rowLp);

            TextView tv = new TextView(this);
            tv.setText(label);
            tv.setTextSize(13.5f);
            tv.setTextColor(0xFFF1F5F9);
            tv.setLayoutParams(new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1.0f));
            row.addView(tv);

            TextView price = new TextView(this);
            price.setText("$" + amount);
            price.setTextSize(12.5f);
            price.setGravity(Gravity.CENTER);
            price.setTextColor(0xFF7DD3FC);
            price.setBackground(roundedBox(0xFF0F2942, 0xFF38BDF8, 1, 8f));
            price.setPadding(9, 4, 9, 4);
            LinearLayout.LayoutParams priceLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
            );
            priceLp.setMargins(0, 0, 8, 0);
            price.setLayoutParams(priceLp);
            row.addView(price);

            Button del = new Button(this);
            del.setText("×");
            del.setTextSize(14f);
            del.setBackground(roundedBox(0xFF3B151D, 0xFFDC2626, 1, 10f));
            del.setTextColor(0xFFFCA5A5);
            del.setLayoutParams(new LinearLayout.LayoutParams(34, 34));
            del.setOnClickListener(new View.OnClickListener() {
                @Override
                public void onClick(View v) {
                    db.deleteExpense(id);
                    render();
                }
            });
            row.addView(del);

            contentList.addView(row);
        }
        c.close();
    }

    private void renderDbStatus(int totalH, int doneH, int spend) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(roundedBox(0xFF162033, 0xFF26334A, 1, 14f));
        card.setPadding(14, 14, 14, 14);
        LinearLayout.LayoutParams cardLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        cardLp.setMargins(0, 0, 0, 12);
        card.setLayoutParams(cardLp);

        TextView title = new TextView(this);
        title.setText("SQLite Engine · pocket_pulse.db");
        title.setTextSize(14f);
        title.setTextColor(0xFFF8FAFC);
        card.addView(title);

        TextView info = new TextView(this);
        info.setText(
            "\n• habits table: " + totalH + " rows (" + doneH + " completed)\n" +
            "• expenses table: " + db.countExpenses() + " rows ($" + spend + " total)\n" +
            "• SharedPreferences: active tab persisted\n\n" +
            "Every tap runs compiled Dalvik DEX bytecode & SQLite inside an isolated ZIPP-Android Web Worker."
        );
        info.setTextSize(12.5f);
        info.setTextColor(0xFF94A3B8);
        card.addView(info);
        contentList.addView(card);

        Button resetBtn = new Button(this);
        resetBtn.setText("Reset Demo SQLite Data");
        resetBtn.setTextSize(13f);
        resetBtn.setBackground(roundedBox(0xFFDC2626, 0xFFF87171, 1, 12f));
        resetBtn.setTextColor(0xFFFFFFFF);
        resetBtn.setLayoutParams(new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 44));
        resetBtn.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                db.resetDemo();
                switchTab("habits");
            }
        });
        contentList.addView(resetBtn);
    }
}
