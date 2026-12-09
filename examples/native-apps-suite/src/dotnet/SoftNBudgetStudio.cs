using System;
using System.Collections.Generic;
using System.Drawing;
using System.Windows.Forms;

namespace SoftNBudgetStudio
{
    public class ExpenseItem
    {
        public string Title { get; set; }
        public string Category { get; set; }
        public decimal Amount { get; set; }
        public string DateText { get; set; }
    }

    public class StudioForm : Form
    {
        private const decimal MonthlyBudget = 4500m;

        private readonly List<ExpenseItem> expenses = new List<ExpenseItem>();
        private Label lblSpendVal;
        private Label lblRemainVal;
        private Label lblCountVal;
        private ProgressBar pbBudget;

        private ComboBox cmbFilter;
        private TextBox txtSearch;
        private DataGridView gridExpenses;
        private TextBox txtNewTitle;
        private ComboBox cmbNewCat;
        private NumericUpDown numNewAmount;

        private PictureBox sketchBox;
        private Bitmap sketchBmp;
        private bool drawing;
        private Point lastPt;
        private Color brushColor = Color.FromArgb(16, 185, 129);
        private TrackBar trkBrush;
        private Label lblBrushInfo;
        private int strokes;

        private NumericUpDown numPrincipal;
        private NumericUpDown numApr;
        private NumericUpDown numYears;
        private CheckBox chkGst;
        private Label lblLoanMonthly;
        private Label lblLoanInterest;
        private Label lblLoanTotal;

        public StudioForm()
        {
            Text = "SoftN Budget & Sketch Studio  ·  .NET WinForms";
            ClientSize = new Size(740, 495);
            BackColor = Color.FromArgb(245, 247, 250);
            Font = new Font("Segoe UI", 9.5f);

            SeedExpenses();
            BuildHeader();
            BuildTabs();
            RefreshExpenses();
            RecalcLoan();
        }

        private void SeedExpenses()
        {
            expenses.Add(new ExpenseItem { Title = "Cloud GPU Cluster", Category = "Cloud", Amount = 1240m, DateText = "2026-12-01" });
            expenses.Add(new ExpenseItem { Title = "Design System Pro", Category = "Design", Amount = 420m, DateText = "2026-12-02" });
            expenses.Add(new ExpenseItem { Title = "CI Build Runners", Category = "Cloud", Amount = 680m, DateText = "2026-12-03" });
            expenses.Add(new ExpenseItem { Title = "Mechanical Keyboards", Category = "Hardware", Amount = 510m, DateText = "2026-12-05" });
            expenses.Add(new ExpenseItem { Title = "Sydney Tech Summit", Category = "Travel", Amount = 390m, DateText = "2026-12-06" });
            expenses.Add(new ExpenseItem { Title = "Team Offsite Lunch", Category = "Team", Amount = 265m, DateText = "2026-12-08" });
            expenses.Add(new ExpenseItem { Title = "Domains & TLS Renewals", Category = "Cloud", Amount = 145m, DateText = "2026-12-09" });
        }

        private void BuildHeader()
        {
            var hdr = new Panel
            {
                Location = new Point(0, 0),
                Size = new Size(740, 74),
                BackColor = Color.FromArgb(15, 23, 42)
            };
            Controls.Add(hdr);

            var title = new Label
            {
                Text = "SoftN Budget & Sketch Studio",
                Location = new Point(16, 10),
                Size = new Size(280, 24),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 12f, FontStyle.Bold)
            };
            hdr.Controls.Add(title);

            var sub = new Label
            {
                Text = "Compiled C# WinForms (.exe) · Sandboxed in ZIPP-.NET",
                Location = new Point(16, 36),
                Size = new Size(320, 18),
                ForeColor = Color.FromArgb(148, 163, 184),
                Font = new Font("Segoe UI", 8.5f)
            };
            hdr.Controls.Add(sub);

            lblSpendVal = new Label
            {
                Text = "$0",
                Location = new Point(360, 10),
                Size = new Size(120, 24),
                ForeColor = Color.FromArgb(52, 211, 153),
                Font = new Font("Segoe UI", 12f, FontStyle.Bold)
            };
            hdr.Controls.Add(lblSpendVal);
            hdr.Controls.Add(new Label
            {
                Text = "Total Spend",
                Location = new Point(360, 36),
                Size = new Size(110, 16),
                ForeColor = Color.FromArgb(148, 163, 184),
                Font = new Font("Segoe UI", 8f)
            });

            lblRemainVal = new Label
            {
                Text = "$4,500",
                Location = new Point(490, 10),
                Size = new Size(120, 24),
                ForeColor = Color.FromArgb(96, 165, 250),
                Font = new Font("Segoe UI", 12f, FontStyle.Bold)
            };
            hdr.Controls.Add(lblRemainVal);
            hdr.Controls.Add(new Label
            {
                Text = "Budget Left ($4.5k)",
                Location = new Point(490, 36),
                Size = new Size(120, 16),
                ForeColor = Color.FromArgb(148, 163, 184),
                Font = new Font("Segoe UI", 8f)
            });

            lblCountVal = new Label
            {
                Text = "7 items",
                Location = new Point(622, 12),
                Size = new Size(102, 20),
                ForeColor = Color.FromArgb(248, 250, 252),
                Font = new Font("Segoe UI", 9.5f, FontStyle.Bold)
            };
            hdr.Controls.Add(lblCountVal);

            pbBudget = new ProgressBar
            {
                Location = new Point(622, 36),
                Size = new Size(102, 16),
                Minimum = 0,
                Maximum = 100,
                Value = 50
            };
            hdr.Controls.Add(pbBudget);
        }

        private void BuildTabs()
        {
            var tabs = new TabControl
            {
                Location = new Point(12, 84),
                Size = new Size(716, 400)
            };
            Controls.Add(tabs);

            var tabLedger = new TabPage("Expense Ledger");
            tabLedger.BackColor = Color.FromArgb(248, 250, 252);
            BuildLedgerTab(tabLedger);
            tabs.TabPages.Add(tabLedger);

            var tabSketch = new TabPage("Vector Sketch Pad");
            tabSketch.BackColor = Color.FromArgb(248, 250, 252);
            BuildSketchTab(tabSketch);
            tabs.TabPages.Add(tabSketch);

            var tabLoan = new TabPage("Loan & GST Calc");
            tabLoan.BackColor = Color.FromArgb(248, 250, 252);
            BuildLoanTab(tabLoan);
            tabs.TabPages.Add(tabLoan);
        }

        private void BuildLedgerTab(TabPage page)
        {
            page.Controls.Add(new Label { Text = "Category:", Location = new Point(12, 14), Size = new Size(64, 20) });

            cmbFilter = new ComboBox
            {
                Location = new Point(78, 10),
                Size = new Size(132, 24),
                DropDownStyle = ComboBoxStyle.DropDownList
            };
            cmbFilter.Items.AddRange(new object[] { "All Categories", "Cloud", "Design", "Hardware", "Travel", "Team" });
            cmbFilter.SelectedIndex = 0;
            cmbFilter.SelectedIndexChanged += (s, e) => RefreshExpenses();
            page.Controls.Add(cmbFilter);

            page.Controls.Add(new Label { Text = "Search:", Location = new Point(222, 14), Size = new Size(52, 20) });
            txtSearch = new TextBox { Location = new Point(276, 10), Size = new Size(210, 24) };
            txtSearch.TextChanged += (s, e) => RefreshExpenses();
            page.Controls.Add(txtSearch);

            var btnSummary = new Button
            {
                Text = "Summary",
                Location = new Point(500, 8),
                Size = new Size(102, 28),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White
            };
            btnSummary.Click += (s, e) => ShowSummaryDialog();
            page.Controls.Add(btnSummary);

            var btnDelete = new Button
            {
                Text = "Remove",
                Location = new Point(610, 8),
                Size = new Size(84, 28)
            };
            btnDelete.Click += (s, e) => RemoveSelectedExpense();
            page.Controls.Add(btnDelete);

            gridExpenses = new DataGridView
            {
                Location = new Point(12, 46),
                Size = new Size(682, 246),
                ReadOnly = true,
                AllowUserToAddRows = false,
                SelectionMode = DataGridViewSelectionMode.FullRowSelect
            };
            gridExpenses.Columns.Add("Title", "Expense Description");
            gridExpenses.Columns.Add("Category", "Category");
            gridExpenses.Columns.Add("Amount", "Amount ($)");
            gridExpenses.Columns.Add("Date", "Date");
            gridExpenses.Columns[0].Width = 280;
            gridExpenses.Columns[1].Width = 120;
            gridExpenses.Columns[2].Width = 120;
            gridExpenses.Columns[3].Width = 130;
            page.Controls.Add(gridExpenses);

            // Quick-add expense strip
            var addPanel = new Panel
            {
                Location = new Point(12, 302),
                Size = new Size(682, 54),
                BackColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle
            };
            page.Controls.Add(addPanel);

            addPanel.Controls.Add(new Label { Text = "New Expense:", Location = new Point(10, 17), Size = new Size(88, 20) });
            txtNewTitle = new TextBox { Text = "Monitoring Plan", Location = new Point(100, 14), Size = new Size(195, 24) };
            addPanel.Controls.Add(txtNewTitle);

            cmbNewCat = new ComboBox
            {
                Location = new Point(304, 14),
                Size = new Size(106, 24),
                DropDownStyle = ComboBoxStyle.DropDownList
            };
            cmbNewCat.Items.AddRange(new object[] { "Cloud", "Design", "Hardware", "Travel", "Team" });
            cmbNewCat.SelectedIndex = 0;
            addPanel.Controls.Add(cmbNewCat);

            numNewAmount = new NumericUpDown
            {
                Location = new Point(418, 14),
                Size = new Size(96, 24),
                Minimum = 1,
                Maximum = 50000,
                Value = 180
            };
            addPanel.Controls.Add(numNewAmount);

            var btnAdd = new Button
            {
                Text = "+ Add Expense",
                Location = new Point(524, 12),
                Size = new Size(142, 28),
                BackColor = Color.FromArgb(16, 185, 129),
                ForeColor = Color.White
            };
            btnAdd.Click += (s, e) => AddExpense();
            addPanel.Controls.Add(btnAdd);
        }

        private void RefreshExpenses()
        {
            string cat = cmbFilter.SelectedItem != null ? cmbFilter.SelectedItem.ToString() : "All Categories";
            string q = (txtSearch.Text ?? "").Trim().ToLowerInvariant();

            gridExpenses.Rows.Clear();
            decimal total = 0m;
            for (int i = 0; i < expenses.Count; i++)
            {
                var item = expenses[i];
                total += item.Amount;
                bool matchCat = cat == "All Categories" || item.Category == cat;
                bool matchQ = q.Length == 0 || item.Title.ToLowerInvariant().Contains(q) || item.Category.ToLowerInvariant().Contains(q);
                if (matchCat && matchQ)
                {
                    gridExpenses.Rows.Add(item.Title, item.Category, "$" + item.Amount.ToString("N2"), item.DateText);
                }
            }

            decimal remain = MonthlyBudget - total;
            lblSpendVal.Text = "$" + total.ToString("N0");
            lblRemainVal.Text = (remain >= 0 ? "$" : "-$") + Math.Abs(remain).ToString("N0");
            lblRemainVal.ForeColor = remain >= 0 ? Color.FromArgb(96, 165, 250) : Color.FromArgb(248, 113, 113);
            lblCountVal.Text = expenses.Count + " items";
            int pct = (int)Math.Max(0, Math.Min(100, (total / MonthlyBudget) * 100m));
            pbBudget.Value = pct;
        }

        private void AddExpense()
        {
            string title = (txtNewTitle.Text ?? "").Trim();
            if (title.Length == 0) return;
            string cat = cmbNewCat.SelectedItem != null ? cmbNewCat.SelectedItem.ToString() : "Cloud";
            expenses.Add(new ExpenseItem
            {
                Title = title,
                Category = cat,
                Amount = numNewAmount.Value,
                DateText = "2026-12-09"
            });
            txtNewTitle.Text = "";
            RefreshExpenses();
        }

        private void RemoveSelectedExpense()
        {
            if (gridExpenses.SelectedRows.Count == 0) return;
            object val = gridExpenses.SelectedRows[0].Cells[0].Value;
            if (val == null) return;
            string name = val.ToString();
            for (int i = expenses.Count - 1; i >= 0; i--)
            {
                if (expenses[i].Title == name)
                {
                    expenses.RemoveAt(i);
                    break;
                }
            }
            RefreshExpenses();
        }

        private void ShowSummaryDialog()
        {
            decimal total = 0m;
            for (int i = 0; i < expenses.Count; i++) total += expenses[i].Amount;
            decimal pct = (total / MonthlyBudget) * 100m;
            MessageBox.Show(
                "Entries: " + expenses.Count + "\nTotal Spend: $" + total.ToString("N2") +
                "\nMonthly Budget: $" + MonthlyBudget.ToString("N2") +
                "\nUtilization: " + pct.ToString("N1") + "%",
                "Monthly Budget Summary",
                MessageBoxButtons.OK,
                MessageBoxIcon.Information
            );
        }

        private void BuildSketchTab(TabPage page)
        {
            sketchBmp = new Bitmap(476, 336);
            DrawStarterArtwork();

            sketchBox = new PictureBox
            {
                Location = new Point(14, 14),
                Size = new Size(476, 336),
                BorderStyle = BorderStyle.FixedSingle,
                Image = sketchBmp
            };
            sketchBox.MouseDown += (s, e) => { drawing = true; lastPt = e.Location; strokes++; UpdateBrushLabel(); };
            sketchBox.MouseMove += (s, e) =>
            {
                if (!drawing) return;
                using (var g = Graphics.FromImage(sketchBmp))
                using (var pen = new Pen(brushColor, trkBrush.Value))
                {
                    g.DrawLine(pen, lastPt, e.Location);
                }
                lastPt = e.Location;
                sketchBox.Invalidate();
            };
            sketchBox.MouseUp += (s, e) => { drawing = false; };
            page.Controls.Add(sketchBox);

            var tools = new Panel
            {
                Location = new Point(504, 14),
                Size = new Size(190, 336),
                BackColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle
            };
            page.Controls.Add(tools);

            tools.Controls.Add(new Label
            {
                Text = "Draw on Canvas",
                Location = new Point(12, 12),
                Size = new Size(160, 20),
                Font = new Font("Segoe UI", 10f, FontStyle.Bold)
            });

            AddSwatch(tools, "Emerald", Color.FromArgb(16, 185, 129), 12, 42);
            AddSwatch(tools, "Cobalt", Color.FromArgb(37, 99, 235), 100, 42);
            AddSwatch(tools, "Coral", Color.FromArgb(244, 63, 94), 12, 76);
            AddSwatch(tools, "Amber", Color.FromArgb(245, 158, 11), 100, 76);
            AddSwatch(tools, "Ink", Color.FromArgb(15, 23, 42), 12, 110);

            lblBrushInfo = new Label
            {
                Text = "Brush: 5px · Strokes: 0",
                Location = new Point(12, 152),
                Size = new Size(166, 20)
            };
            tools.Controls.Add(lblBrushInfo);

            trkBrush = new TrackBar
            {
                Location = new Point(10, 174),
                Size = new Size(168, 36),
                Minimum = 2,
                Maximum = 16,
                Value = 5
            };
            trkBrush.ValueChanged += (s, e) => UpdateBrushLabel();
            tools.Controls.Add(trkBrush);

            var btnChart = new Button
            {
                Text = "Render Spend Chart",
                Location = new Point(12, 226),
                Size = new Size(164, 32),
                BackColor = Color.FromArgb(37, 99, 235),
                ForeColor = Color.White
            };
            btnChart.Click += (s, e) => { DrawSpendChart(); sketchBox.Invalidate(); };
            tools.Controls.Add(btnChart);

            var btnClear = new Button
            {
                Text = "Clear Canvas",
                Location = new Point(12, 268),
                Size = new Size(164, 30)
            };
            btnClear.Click += (s, e) =>
            {
                using (var g = Graphics.FromImage(sketchBmp)) { g.Clear(Color.FromArgb(15, 23, 42)); }
                strokes = 0;
                UpdateBrushLabel();
                sketchBox.Invalidate();
            };
            tools.Controls.Add(btnClear);
        }

        private void AddSwatch(Panel parent, string name, Color col, int x, int y)
        {
            var btn = new Button
            {
                Text = name,
                Location = new Point(x, y),
                Size = new Size(80, 26),
                BackColor = col,
                ForeColor = Color.White
            };
            btn.Click += (s, e) => { brushColor = col; };
            parent.Controls.Add(btn);
        }

        private void UpdateBrushLabel()
        {
            if (lblBrushInfo != null && trkBrush != null)
            {
                lblBrushInfo.Text = "Brush: " + trkBrush.Value + "px · Strokes: " + strokes;
            }
        }

        private void DrawStarterArtwork()
        {
            DrawSpendChart();
        }

        private void DrawSpendChart()
        {
            using (var g = Graphics.FromImage(sketchBmp))
            {
                g.Clear(Color.FromArgb(15, 23, 42));
                string[] cats = { "Cloud", "Design", "Hardware", "Travel", "Team" };
                Color[] colors =
                {
                    Color.FromArgb(52, 211, 153),
                    Color.FromArgb(96, 165, 250),
                    Color.FromArgb(244, 114, 182),
                    Color.FromArgb(251, 191, 36),
                    Color.FromArgb(167, 139, 250)
                };
                decimal[] sums = new decimal[cats.Length];
                decimal maxVal = 100m;
                for (int i = 0; i < expenses.Count; i++)
                {
                    for (int c = 0; c < cats.Length; c++)
                    {
                        if (expenses[i].Category == cats[c])
                        {
                            sums[c] += expenses[i].Amount;
                            if (sums[c] > maxVal) maxVal = sums[c];
                        }
                    }
                }

                using (var gridPen = new Pen(Color.FromArgb(30, 41, 59), 1))
                {
                    for (int y = 50; y <= 270; y += 55) g.DrawLine(gridPen, 28, y, 452, y);
                }

                using (var titleBrush = new SolidBrush(Color.FromArgb(241, 245, 249)))
                using (var titleFont = new Font("Segoe UI", 11f, FontStyle.Bold))
                {
                    g.DrawString("Spend by Category (GDI+ Bitmap · Drag to Sketch)", titleFont, titleBrush, 24, 16);
                }

                using (var lblBrush = new SolidBrush(Color.FromArgb(203, 213, 225)))
                using (var lblFont = new Font("Segoe UI", 8.5f))
                {
                    for (int c = 0; c < cats.Length; c++)
                    {
                        int x = 38 + c * 84;
                        int barH = (int)((sums[c] / maxVal) * 195m);
                        if (barH < 8) barH = 8;
                        int y = 272 - barH;
                        using (var br = new SolidBrush(colors[c]))
                        {
                            g.FillRectangle(br, x, y, 52, barH);
                        }
                        g.DrawString(cats[c], lblFont, lblBrush, x + 2, 280);
                        g.DrawString("$" + sums[c].ToString("N0"), lblFont, lblBrush, x + 2, y - 18);
                    }
                }
            }
        }

        private void BuildLoanTab(TabPage page)
        {
            var card = new Panel
            {
                Location = new Point(20, 18),
                Size = new Size(330, 326),
                BackColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle
            };
            page.Controls.Add(card);

            card.Controls.Add(new Label
            {
                Text = "Equipment Finance & GST",
                Location = new Point(16, 14),
                Size = new Size(280, 24),
                Font = new Font("Segoe UI", 11f, FontStyle.Bold)
            });

            card.Controls.Add(new Label { Text = "Principal ($ AUD):", Location = new Point(16, 56), Size = new Size(140, 22) });
            numPrincipal = new NumericUpDown
            {
                Location = new Point(164, 52),
                Size = new Size(140, 26),
                Minimum = 500,
                Maximum = 500000,
                Increment = 500,
                Value = 18000
            };
            numPrincipal.ValueChanged += (s, e) => RecalcLoan();
            card.Controls.Add(numPrincipal);

            card.Controls.Add(new Label { Text = "Annual APR (%):", Location = new Point(16, 100), Size = new Size(140, 22) });
            numApr = new NumericUpDown
            {
                Location = new Point(164, 96),
                Size = new Size(140, 26),
                DecimalPlaces = 2,
                Minimum = 0,
                Maximum = 25,
                Increment = 0.25m,
                Value = 6.50m
            };
            numApr.ValueChanged += (s, e) => RecalcLoan();
            card.Controls.Add(numApr);

            card.Controls.Add(new Label { Text = "Term (Years):", Location = new Point(16, 144), Size = new Size(140, 22) });
            numYears = new NumericUpDown
            {
                Location = new Point(164, 140),
                Size = new Size(140, 26),
                Minimum = 1,
                Maximum = 15,
                Value = 3
            };
            numYears.ValueChanged += (s, e) => RecalcLoan();
            card.Controls.Add(numYears);

            chkGst = new CheckBox
            {
                Text = "Include 10% Australian GST on principal",
                Location = new Point(16, 190),
                Size = new Size(290, 24),
                Checked = true
            };
            chkGst.CheckedChanged += (s, e) => RecalcLoan();
            card.Controls.Add(chkGst);

            var outCard = new Panel
            {
                Location = new Point(370, 18),
                Size = new Size(320, 326),
                BackColor = Color.FromArgb(15, 23, 42)
            };
            page.Controls.Add(outCard);

            outCard.Controls.Add(new Label
            {
                Text = "Estimated Monthly Payment",
                Location = new Point(20, 24),
                Size = new Size(260, 20),
                ForeColor = Color.FromArgb(148, 163, 184)
            });
            lblLoanMonthly = new Label
            {
                Text = "$0.00 / mo",
                Location = new Point(20, 48),
                Size = new Size(280, 40),
                ForeColor = Color.FromArgb(52, 211, 153),
                Font = new Font("Segoe UI", 20f, FontStyle.Bold)
            };
            outCard.Controls.Add(lblLoanMonthly);

            outCard.Controls.Add(new Label
            {
                Text = "Total Interest",
                Location = new Point(20, 120),
                Size = new Size(240, 18),
                ForeColor = Color.FromArgb(148, 163, 184)
            });
            lblLoanInterest = new Label
            {
                Text = "$0.00",
                Location = new Point(20, 142),
                Size = new Size(260, 28),
                ForeColor = Color.FromArgb(96, 165, 250),
                Font = new Font("Segoe UI", 14f, FontStyle.Bold)
            };
            outCard.Controls.Add(lblLoanInterest);

            outCard.Controls.Add(new Label
            {
                Text = "Total Payable (Incl. GST if ticked)",
                Location = new Point(20, 202),
                Size = new Size(260, 18),
                ForeColor = Color.FromArgb(148, 163, 184)
            });
            lblLoanTotal = new Label
            {
                Text = "$0.00",
                Location = new Point(20, 224),
                Size = new Size(260, 28),
                ForeColor = Color.White,
                Font = new Font("Segoe UI", 14f, FontStyle.Bold)
            };
            outCard.Controls.Add(lblLoanTotal);
        }

        private void RecalcLoan()
        {
            double p = (double)numPrincipal.Value * (chkGst.Checked ? 1.10 : 1.0);
            double r = ((double)numApr.Value / 100.0) / 12.0;
            int n = (int)numYears.Value * 12;
            double monthly;
            if (r <= 0.000001)
            {
                monthly = p / n;
            }
            else
            {
                double f = Math.Pow(1.0 + r, n);
                monthly = p * (r * f) / (f - 1.0);
            }
            double total = monthly * n;
            double interest = total - p;
            lblLoanMonthly.Text = "$" + monthly.ToString("N2") + " / mo";
            lblLoanInterest.Text = "$" + interest.ToString("N2");
            lblLoanTotal.Text = "$" + total.ToString("N2");
        }
    }

    internal static class Program
    {
        [STAThread]
        private static void Main()
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new StudioForm());
        }
    }
}
