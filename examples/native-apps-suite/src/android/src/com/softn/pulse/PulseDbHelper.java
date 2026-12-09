package com.softn.pulse;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

public class PulseDbHelper extends SQLiteOpenHelper {
    public static final String DB_NAME = "pocket_pulse.db";
    public static final int DB_VERSION = 1;

    public PulseDbHelper(Context context) {
        super(context, DB_NAME, null, DB_VERSION);
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS habits (_id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT, streak INTEGER, done INTEGER)");
        db.execSQL("CREATE TABLE IF NOT EXISTS expenses (_id INTEGER PRIMARY KEY AUTOINCREMENT, label TEXT, amount INTEGER)");
        seedData(db);
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
        db.execSQL("DROP TABLE IF EXISTS habits");
        db.execSQL("DROP TABLE IF EXISTS expenses");
        onCreate(db);
    }

    public void seedData(SQLiteDatabase db) {
        insertHabit(db, "Hydrate 2L Water", 12, 1);
        insertHabit(db, "Deep Work 45m", 9, 1);
        insertHabit(db, "Ship Code Review", 6, 1);
        insertHabit(db, "Afternoon Walk", 4, 0);
        insertHabit(db, "Inbox Zero", 7, 1);
        insertHabit(db, "Read 20 Pages", 5, 0);

        insertExpense(db, "Flat White Coffee", 5);
        insertExpense(db, "Ramen Lunch", 18);
        insertExpense(db, "Sydney Metro Pass", 6);
    }

    private void insertHabit(SQLiteDatabase db, String title, int streak, int done) {
        ContentValues cv = new ContentValues();
        cv.put("title", title);
        cv.put("streak", Integer.valueOf(streak));
        cv.put("done", Integer.valueOf(done));
        db.insert("habits", null, cv);
    }

    private void insertExpense(SQLiteDatabase db, String label, int amount) {
        ContentValues cv = new ContentValues();
        cv.put("label", label);
        cv.put("amount", Integer.valueOf(amount));
        db.insert("expenses", null, cv);
    }

    public void addHabit(String title) {
        SQLiteDatabase db = getWritableDatabase();
        insertHabit(db, title, 1, 0);
    }

    public void setHabitDone(int id, boolean done) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("done", Integer.valueOf(done ? 1 : 0));
        db.update("habits", cv, "_id = ?", new String[] { String.valueOf(id) });
    }

    public void addExpense(String label, int amount) {
        SQLiteDatabase db = getWritableDatabase();
        insertExpense(db, label, amount);
    }

    public void deleteExpense(int id) {
        SQLiteDatabase db = getWritableDatabase();
        db.delete("expenses", "_id = ?", new String[] { String.valueOf(id) });
    }

    public void resetDemo() {
        SQLiteDatabase db = getWritableDatabase();
        db.execSQL("DELETE FROM habits");
        db.execSQL("DELETE FROM expenses");
        seedData(db);
    }

    public int countHabits() {
        Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM habits", null);
        int n = c.moveToFirst() ? c.getInt(0) : 0;
        c.close();
        return n;
    }

    public int countDoneHabits() {
        Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM habits WHERE done = 1", null);
        int n = c.moveToFirst() ? c.getInt(0) : 0;
        c.close();
        return n;
    }

    public int totalSpend() {
        Cursor c = getReadableDatabase().rawQuery("SELECT SUM(amount) FROM expenses", null);
        int n = c.moveToFirst() ? c.getInt(0) : 0;
        c.close();
        return n;
    }

    public int countExpenses() {
        Cursor c = getReadableDatabase().rawQuery("SELECT COUNT(*) FROM expenses", null);
        int n = c.moveToFirst() ? c.getInt(0) : 0;
        c.close();
        return n;
    }

    public Cursor queryHabits() {
        return getReadableDatabase().rawQuery("SELECT _id, title, streak, done FROM habits ORDER BY _id ASC", null);
    }

    public Cursor queryExpenses() {
        return getReadableDatabase().rawQuery("SELECT _id, label, amount FROM expenses ORDER BY _id DESC", null);
    }
}
