const express = require("express");
const { pool } = require("./dbConfig");
const bcrypt = require("bcrypt");
const passport = require("passport");
const flash = require("express-flash");
const session = require("express-session");
require("dotenv").config();
const multer = require("multer");
const app = express();
const PORT = process.env.PORT || 5000;
const upload = multer({ storage: multer.memoryStorage() });
const initializePassport = require("./passportConfig");
initializePassport(passport);
app.use(express.urlencoded({ extended: false }));
app.use(express.json());
app.set("view engine", "ejs");
app.use(
  session({
    secret: process.env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
  })
);
app.use(passport.initialize());
app.use(passport.session());
app.use(flash());
app.get("/", (req, res) => {
  res.render("index");
});
app.get("/users/register", checkAuthenticated, (req, res) => {
  res.render("register.ejs");
});
app.get("/users/update_profile", checkNotAuthenticated, (req, res) => {
  res.render("update_profile", { user: req.user });
});
app.get("/users/login", checkAuthenticated, (req, res) => {
  res.render("login.ejs");
});
app.get("/users/dashboard", checkNotAuthenticated, (req, res) => {
  const user = req.user; 
  const isRenter = user.choice === "Option 1";
  const isBrokerOrOwner = user.choice === "Option 2" || user.choice === "Option 3"; 
  res.render("dashboard", { user, isRenter, isBrokerOrOwner });
});
app.get("/users/property/add", checkNotAuthenticated, (req, res) => {
  res.render("add_property.ejs");
});
app.get("/users/property/update/:id", checkNotAuthenticated, async (req, res) => {
  const { id } = req.params;
  try {
    const query = `
      SELECT property_id, location, description, price, availability_status, bedrooms, amenities, image, type
      FROM property
      WHERE property_id = $1;
    `;
    const result = await pool.query(query, [id]);
    if (result.rows.length === 0) {
      req.flash("error_msg", "Property not found.");
      return res.redirect("/users/property/mylistings");
    }
    res.render("update_property", { property: result.rows[0] });
  } catch (err) {
    console.error(err);
    req.flash("error_msg", "Error fetching property details.");
    res.redirect("/users/property/mylistings");
  }
});
app.post("/users/property/add", checkNotAuthenticated, upload.single("image"), async (req, res) => {
  const {
    location,
    description,
    price,
    availability_status,
    bedrooms,
    amenities,
    type
  } = req.body;
  const userId = req.user.id; 
  const userRole = req.user.choice; 
  const column = userRole === "Option 2" ? "broker_id" : "owner_id"; 
  let errors = [];
  if (!location || !description || !price || !availability_status || !bedrooms || !type) {
    errors.push({ message: "Please fill in all required fields." });
  }
  if (!["Addis Ketema", "Akaky Kaliti", "Arada", "Bole", "Gulele", "Kirkos", "Kolfe Keranio", "Lideta", "Nifas Silk-Lafto", "Yeka"].includes(location)) {
    errors.push({ message: "Invalid location selected." });
  }
  if (isNaN(price) || price <= 0) {
    errors.push({ message: "Price must be a positive number." });
  }
  if (bedrooms && (isNaN(bedrooms) || bedrooms < 0)) {
    errors.push({ message: "Bedrooms must be a non-negative number." });
  }
  if (errors.length > 0) {
    return res.render("add_property", { errors, location, description, price, bedrooms, amenities });
  }
  try {
    if (userRole === "Option 3") {
      const propertyCountQuery = `SELECT COUNT(*) AS property_count FROM property WHERE ${column} = $1`;
      const countResult = await pool.query(propertyCountQuery, [userId]);
      const propertyCount = parseInt(countResult.rows[0].property_count, 10) || 0; // Fallback to 0 for new owners
      if (propertyCount >= 10) {
        req.flash("error_msg", "You cannot add more than 10 properties.");
        return res.redirect("/users/property/add");
      }
    }
    const query = `
      INSERT INTO property (location, image, description, price, availability_status, bedrooms, amenities, ${column})
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING property_id;
    `;
    const values = [
      location,
      req.file ? req.file.buffer : null, 
      description,
      price,
      availability_status === "true",
      bedrooms || 0,
      amenities || "",
      userId
    ];
    await pool.query(query, values);
    req.flash("success_msg", "Property added successfully.");
    res.redirect("/users/property/mylistings");
  } catch (err) {
    console.error(err); 
    req.flash("error_msg", "Error adding property.");
    res.redirect("/users/property/add");
  }
});
app.get("/users/property/mylistings", checkNotAuthenticated, async (req, res) => {
  try {
    const userId = req.user.id;
    const column = req.user.choice === "Option 2" ? "broker_id" : "owner_id";
    const query = `
      SELECT property_id, location, description, price, availability_status, bedrooms, amenities, created_at, image, type
      FROM property
      WHERE ${column} = $1
      ORDER BY created_at DESC;
    `;
    const result = await pool.query(query, [userId]);
    res.render("view_listings", { properties: result.rows });
  } catch (err) {
    console.error(err);
    req.flash("error_msg", "Error retrieving listings.");
    res.redirect("/users/dashboard");
  }
});
app.post("/users/property/update/:id", upload.single("image"), async (req, res) => {
  const { id } = req.params;
  const { location, description, price, availability_status, bedrooms, amenities, type } = req.body;

  let errors = [];
  if (price && (isNaN(price) || price <= 0)) {
    errors.push({ message: "Price must be a positive number." });
  }
  if (bedrooms && (isNaN(bedrooms) || bedrooms < 0)) {
    errors.push({ message: "Bedrooms must be a non-negative number." });
  }
  if (location && !["Addis Ketema", "Akaky Kaliti", "Arada", "Bole", "Gulele", "Kirkos", "Kolfe Keranio", "Lideta", "Nifas Silk-Lafto", "Yeka"].includes(location)) {
    errors.push({ message: "Invalid location selected." });
  }
  if (errors.length > 0) {
    req.flash("error_msg", "Validation failed. Please correct the errors.");
    return res.redirect(`/users/property/update/${id}`);
  }
  try {
    const updates = [];
    const values = [];
    if (location) {
      updates.push("location = $" + (updates.length + 1));
      values.push(location);
    }
    if (description) {
      updates.push("description = $" + (updates.length + 1));
      values.push(description);
    }
    if (price) {
      updates.push("price = $" + (updates.length + 1));
      values.push(price);
    }
    if (availability_status) {
      updates.push("availability_status = $" + (updates.length + 1));
      values.push(availability_status === "true");
    }
    if (bedrooms) {
      updates.push("bedrooms = $" + (updates.length + 1));
      values.push(bedrooms);
    }
    if (amenities) {
      updates.push("amenities = $" + (updates.length + 1));
      values.push(amenities);
    }
    if (type) {
      updates.push("type = $" + (updates.length + 1));
      values.push(type);
    }
    if (req.file) {
      updates.push("image = $" + (updates.length + 1));
      values.push(req.file.buffer);
    }
    if (updates.length === 0) {
      req.flash("error_msg", "No updates provided.");
      return res.redirect(`/users/property/update/${id}`);
    }
    const query = `
      UPDATE property
      SET ${updates.join(", ")}
      WHERE property_id = $${updates.length + 1};
    `;
    values.push(id); 
    await pool.query(query, values);
    req.flash("success_msg", "Property updated successfully!");
    res.redirect("/users/property/mylistings");
  } catch (err) {
    console.error(err);
    req.flash("error_msg", "Error updating property. Please try again.");
    res.redirect(`/users/property/update/${id}`);
  }
});
app.post("/users/update_profile", checkNotAuthenticated, async (req, res) => {
  const { first_name, last_name, phone_number, email, new_password, confirm_new_password } = req.body;
  const userId = req.user.id;
  let errors = [];
  if (new_password || confirm_new_password) {
    if (new_password.length < 6) {
      errors.push({ message: "New password must be at least 6 characters long." });
    } else if (new_password !== confirm_new_password) {
      errors.push({ message: "New password and confirm password do not match." });
    }
  }
  if (errors.length > 0) {
    return res.render("update_profile", { errors, user: req.user });
  }
  try {
    const updates = [];
    const values = [];
    if (first_name && first_name !== req.user.first_name) {
      updates.push("first_name = $" + (updates.length + 1));
      values.push(first_name);
    }
    if (last_name && last_name !== req.user.last_name) {
      updates.push("last_name = $" + (updates.length + 1));
      values.push(last_name);
    }
    if (phone_number && phone_number !== req.user.phone_number) {
      updates.push("phone_number = $" + (updates.length + 1));
      values.push(phone_number);
    }
    if (email && email !== req.user.email) {
      updates.push("email = $" + (updates.length + 1));
      values.push(email);
    }
    if (new_password) {
      const hashedPassword = await bcrypt.hash(new_password, 10);
      updates.push("password = $" + (updates.length + 1));
      values.push(hashedPassword);
    }
    if (updates.length > 0) {
      values.push(userId);
      const query = `
        UPDATE users
        SET ${updates.join(", ")}
        WHERE id = $${updates.length + 1};
      `;
      await pool.query(query, values);
    }
    req.flash("success_msg", "Profile updated successfully.");
    res.redirect("/users/dashboard");
  } catch (err) {
    console.error(err);
    req.flash("error_msg", "Error updating profile. Please try again.");
    res.redirect("/users/update_profile");
  }
});
app.get("/users/property/search", async (req, res) => {
  const { bedrooms, min_price, max_price, location, amenities,type } = req.query;
  try {
    const conditions = [];
    const values = [];
    if (bedrooms) {
      conditions.push("bedrooms = $" + (conditions.length + 1));
      values.push(bedrooms);
    }
    if (min_price) {
      conditions.push("price >= $" + (conditions.length + 1));
      values.push(min_price);
    }
    if (max_price) {
      conditions.push("price <= $" + (conditions.length + 1));
      values.push(max_price);
    }
    if (location) {
      conditions.push("location ILIKE $" + (conditions.length + 1));
      values.push(`%${location}%`);
    }
    if (type) {
      conditions.push("type ILIKE $" + (conditions.length + 1));
      values.push(`%${type}%`);
    }
    if (amenities) {
      const amenitiesArray = amenities.split(",").map((item) => item.trim());
      amenitiesArray.forEach((amenity) => {
        conditions.push("amenities ILIKE $" + (conditions.length + 1));
        values.push(`%${amenity}%`);
      });
    }
    const query = `
      SELECT property_id, location, type, description, price, availability_status, bedrooms, amenities, image, created_at 
      FROM property
      ${conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : ""}
      ORDER BY created_at DESC;
    `;
    const result = await pool.query(query, values);

    res.render("search", { properties: result.rows });
  } catch (err) {
    console.error(err);
    req.flash("error_msg", "Error fetching listings. Please try again.");
    res.redirect("/users/dashboard");
  }
});
app.get("/users/logout", (req, res) => {
  req.logout((err) => {
    if (err) {
      console.error("Error during logout:", err);
      return res.redirect("/users/dashboard");
    }
    req.flash("success_msg", "You have logged out successfully.");
    res.redirect("/users/login");
  });
});
app.post("/users/register", async (req, res) => {
  const { first_name, last_name, email, phone_number, password, password2, choice } = req.body;
  let errors = [];

  if (!first_name || !last_name || !email || !password || !password2 || !choice || !phone_number) {
    errors.push({ message: "Please enter all fields." });
  }
  const emailExists = await pool.query(`SELECT id FROM users WHERE email = $1`, [email]);

if (emailExists.rows.length > 0) {
  errors.push({ message: "Email is already registered." });
  return res.render("register", { errors, first_name, last_name, email, phone_number });
}
  if (password.length < 6) {
    errors.push({ message: "Password must be at least 6 characters long." });
  }
  if (password !== password2) {
    errors.push({ message: "Passwords do not match." });
  }
  if (errors.length > 0) {
    return res.render("register", { errors, first_name, last_name, email, phone_number });
  }
  try {
    const hashedPassword = await bcrypt.hash(password, 10);
    const result = await pool.query(
      `INSERT INTO users (first_name, last_name, email, phone_number, password, choice)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id;`,
      [first_name, last_name, email, phone_number, hashedPassword, choice]
    );

    req.flash("success_msg", "You are now registered. Please log in.");
    res.redirect("/users/login");
  } catch (err) {
    console.error(err);
    req.flash("error_msg", "Error registering user.");
    res.redirect("/users/register");
  }
});
app.post(
  "/users/login",
  passport.authenticate("local", {
    successRedirect: "/users/dashboard",
    failureRedirect: "/users/login",
    failureFlash: true,
  })
);
function checkAuthenticated(req, res, next) {
  if (req.isAuthenticated()) {
    return res.redirect("/users/dashboard");
  }
  next();
}
function checkNotAuthenticated(req, res, next) {
  if (req.isAuthenticated()) {
    return next();
  }
  res.redirect("/users/login");
}
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
