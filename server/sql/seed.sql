INSERT INTO customers (id, name, prior_refunds) VALUES
('C1','Asha',0), ('C2','Rohan',3), ('C3','Meera',0)
ON CONFLICT DO NOTHING;

INSERT INTO orders (id, customer_id, status, promised_at, delivered_at, delivery_fee) VALUES
('O101','C1','DELIVERED','2026-12-17 19:00+05:30','2026-12-17 19:10+05:30',40),
('O102','C1','DELIVERED','2026-12-17 13:00+05:30','2026-12-17 13:50+05:30',50),
('O103','C1','DELIVERED','2026-12-14 13:00+05:30','2026-12-14 12:55+05:30',40),
('O201','C2','DELIVERED','2026-12-17 18:00+05:30','2026-12-17 18:05+05:30',40),
('O301','C3','OUT_FOR_DELIVERY','2026-12-17 19:45+05:30',NULL,30)
ON CONFLICT DO NOTHING;

INSERT INTO items (order_id, id, name, price) VALUES
('O101','roll','Paneer Roll',180), ('O101','coffee','Cold Coffee',120),
('O102','biryani','Veg Biryani',260), ('O102','platter','Party Platter',900),
('O103','dosa','Masala Dosa',150), ('O201','burger','Burger',220),
('O201','fries','Fries',110), ('O301','pizza','Margherita Pizza',450)
ON CONFLICT DO NOTHING;
