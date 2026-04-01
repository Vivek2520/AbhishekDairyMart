<?php
/**
 * Production-ready PHP Signup Backend
 * Handles user registration with full validation and security
 * 
 * POST Fields: name, email, phone, password
 * Response: JSON {status, message}
 * 
 * XAMPP Ready - Copy to htdocs/
 * Database: mywebsite_db (users table)
 * 
 * @version 1.0.0
 * @author BLACKBOXAI
 */

// Enable error reporting for development (disable in production)
error_reporting(E_ALL);
ini_set('display_errors', 1);
ini_set('log_errors', 1);
ini_set('error_log', 'php_errors.log');

// Log incoming requests for debugging
$request_log = date('Y-m-d H:i:s') . ' POST=' . json_encode($_POST) . ' JSON=' . file_get_contents('php://input') . "\n";
file_put_contents('signup_debug.log', $request_log, FILE_APPEND | LOCK_EX);

// Set JSON response header
header('Content-Type: application/json');

// Database configuration
$DB_HOST = 'localhost';
$DB_USER = 'root';
$DB_PASS = 'Vivek@2003';
$DB_NAME = 'mywebsite_db';

// Function to send JSON response and exit
function sendResponse($status, $message) {
    echo json_encode([
        'status' => $status,
        'message' => $message
    ], JSON_PRETTY_PRINT);
    exit;
}

// Check if POST request
if (isset($_GET['check_email'])) {
    $email = trim($_GET['check_email']);
    $mysqli = new mysqli($DB_HOST, $DB_USER, $DB_PASS, $DB_NAME);
    if ($mysqli->connect_error) {
        sendResponse('error', 'DB error');
    }
    $stmt = $mysqli->prepare('SELECT id FROM users WHERE email = ?');
    $stmt->bind_param('s', $email);
    $stmt->execute();
    $result = $stmt->get_result();
    echo json_encode(['available' => $result->num_rows === 0]);
    $stmt->close();
    $mysqli->close();
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    sendResponse('error', 'Only POST requests allowed');
}

// Get input data - support both JSON and form-data
$jsonInput = json_decode(file_get_contents('php://input'), true);
$name = trim(($jsonInput['name'] ?? $_POST['name'] ?? '') ?? '');
$email = trim(($jsonInput['email'] ?? $_POST['email'] ?? '') ?? '');
$phone = trim(($jsonInput['phone'] ?? $_POST['phone'] ?? '') ?? '');
$password = ($jsonInput['password'] ?? $_POST['password'] ?? '') ?? '';

// === VALIDATION ===
// Check empty fields
if (empty($name)) sendResponse('error', 'Name is required');
if (empty($email)) sendResponse('error', 'Email is required');
if (empty($phone)) sendResponse('error', 'Phone is required');
if (empty($password)) sendResponse('error', 'Password is required');

// Strict validation
if (!filter_var($email, FILTER_VALIDATE_EMAIL)) {
    sendResponse('error', 'Invalid email format');
}
if (!preg_match('/^[0-9]{10}$/', $phone)) {
    sendResponse('error', 'Phone must be exactly 10 digits');
}
if (strlen($password) < 8) {
    sendResponse('error', 'Password must be at least 8 characters');
}

// Sanitize inputs (additional security)
$name = htmlspecialchars($name, ENT_QUOTES, 'UTF-8');
$email = htmlspecialchars($email, ENT_QUOTES, 'UTF-8');
$phone = htmlspecialchars($phone, ENT_QUOTES, 'UTF-8');

// === DATABASE CONNECTION ===
$mysqli = new mysqli($DB_HOST, $DB_USER, $DB_PASS, $DB_NAME);

if ($mysqli->connect_error) {
    sendResponse('error', 'Database connection failed: ' . $mysqli->connect_error);
}

// === CHECK DUPLICATE EMAIL ===
$stmt = $mysqli->prepare('SELECT id FROM users WHERE email = ?');
if (!$stmt) {
    $mysqli->close();
    sendResponse('error', 'Database prepare failed: ' . $mysqli->error);
}

$stmt->bind_param('s', $email);
$stmt->execute();
$result = $stmt->get_result();

if ($result->num_rows > 0) {
    $stmt->close();
    $mysqli->close();
    sendResponse('error', 'Email already exists');
}
$stmt->close();

// === HASH PASSWORD ===
$hashed_password = password_hash($password, PASSWORD_DEFAULT);
if (!$hashed_password) {
    $mysqli->close();
    sendResponse('error', 'Password hashing failed');
}

// === INSERT NEW USER ===
$stmt = $mysqli->prepare('
    INSERT INTO users (name, email, phone, password) 
    VALUES (?, ?, ?, ?)
');
if (!$stmt) {
    $mysqli->close();
    sendResponse('error', 'Database prepare failed: ' . $mysqli->error);
}

$stmt->bind_param('ssss', $name, $email, $phone, $hashed_password);

if ($stmt->execute()) {
    $stmt->close();
    $mysqli->close();
    sendResponse('success', 'Account created successfully');
} else {
    $stmt->close();
    $mysqli->close();
    sendResponse('error', 'Registration failed: ' . $stmt->error);
}

// Close connection (fallback)
$mysqli->close();
?>

