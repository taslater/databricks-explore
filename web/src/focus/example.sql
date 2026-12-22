-- Which categories earn the most each month, counting only large orders.
DECLARE OR REPLACE VARIABLE min_amount DECIMAL(10,2) DEFAULT 100;

-- The product list repeats a SKU for every price change. Keep the highest price.
CREATE OR REPLACE TEMP VIEW current_products AS
SELECT sku, name, category, list_price
FROM demo.sales.products
QUALIFY row_number() OVER (PARTITION BY sku ORDER BY list_price DESC) = 1;

WITH big_orders AS (
  SELECT order_id, customer_id, order_date, status, amount
  FROM demo.sales.orders
  WHERE amount >= min_amount
    AND status <> 'returned'
),
order_lines AS (
  SELECT
    o.order_id,
    o.order_date,
    i.sku,
    i.qty,
    i.qty * i.unit_price AS line_total
  FROM big_orders AS o
  JOIN demo.sales.order_items AS i ON i.order_id = o.order_id
  WHERE i.qty > 0
),
priced AS (
  SELECT l.*, p.category, p.list_price
  FROM order_lines AS l
  LEFT JOIN current_products AS p ON p.sku = l.sku
),
by_month AS (
  SELECT
    date_trunc('month', order_date) AS month,
    category,
    count(DISTINCT order_id) AS orders,
    sum(line_total) AS revenue
  FROM priced
  GROUP BY date_trunc('month', order_date), category
),
ranked AS (
  SELECT *, rank() OVER (PARTITION BY month ORDER BY revenue DESC) AS place
  FROM by_month
)
SELECT month, place, category, orders, revenue
FROM ranked
WHERE place <= 3
ORDER BY month, place;
