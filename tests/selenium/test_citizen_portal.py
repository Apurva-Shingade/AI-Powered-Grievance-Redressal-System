"""Browser smoke tests for the citizen and authority sign-in pages.

These tests intentionally avoid submitting credentials or creating accounts.
"""

from __future__ import annotations

import os
import unittest
from pathlib import Path
from urllib.parse import urljoin

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait


BASE_URL = os.getenv("SELENIUM_BASE_URL", "http://127.0.0.1:3000").rstrip("/")
BROWSER = os.getenv("SELENIUM_BROWSER", "chrome").strip().lower()
DRIVER_PATH = os.getenv("SELENIUM_DRIVER_PATH", "").strip()
HEADLESS = os.getenv("SELENIUM_HEADLESS", "1").strip().lower() not in {"0", "false", "no"}
WAIT_SECONDS = float(os.getenv("SELENIUM_WAIT_SECONDS", "15"))


def create_driver():
    """Create a browser, with cached driver fallbacks for locked-down PCs."""
    options_by_browser = {
        "edge": webdriver.EdgeOptions,
        "chrome": webdriver.ChromeOptions,
    }
    if BROWSER not in options_by_browser:
        raise ValueError("SELENIUM_BROWSER must be 'edge' or 'chrome'.")

    options = options_by_browser[BROWSER]()
    if HEADLESS:
        options.add_argument("--headless=new")
    options.add_argument("--window-size=1440,1000")
    options.add_argument("--disable-gpu")

    if BROWSER == "edge":
        service_type, constructor, executable_name = (
            webdriver.EdgeService,
            webdriver.Edge,
            "msedgedriver.exe" if os.name == "nt" else "msedgedriver",
        )
    else:
        service_type, constructor, executable_name = (
            webdriver.ChromeService,
            webdriver.Chrome,
            "chromedriver.exe" if os.name == "nt" else "chromedriver",
        )

    if DRIVER_PATH:
        return constructor(
            service=service_type(executable_path=DRIVER_PATH), options=options
        )

    try:
        return constructor(service=service_type(), options=options)
    except Exception as manager_error:
        # Selenium Manager can be blocked by Windows application control. Use
        # a previously downloaded, cached driver as a fallback in that case.
        cache_root = Path.home() / ".cache" / "selenium" / (
            "edgedriver" if BROWSER == "edge" else "chromedriver"
        )
        cached_drivers = sorted(
            cache_root.glob(f"**/{executable_name}"),
            key=lambda path: tuple(
                int(part) for part in path.parent.name.split(".") if part.isdigit()
            ),
            reverse=True,
        )
        for driver_path in cached_drivers:
            try:
                return constructor(
                    service=service_type(executable_path=str(driver_path)),
                    options=options,
                )
            except Exception:
                continue
        raise manager_error


class CitizenPortalSmokeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            cls.driver = create_driver()
        except Exception as error:
            raise RuntimeError(
                f"Could not start {BROWSER}. Confirm the browser is installed and Selenium Manager "
                "can resolve its driver, or set SELENIUM_DRIVER_PATH to a matching driver executable. "
                f"Original error: {error}"
            ) from error
        # The officer card reads /authorities/public on mount. Keep the smoke
        # suite isolated from any locally running backend and its database.
        cls.driver.execute_cdp_cmd("Network.enable", {})
        cls.driver.execute_cdp_cmd(
            "Network.setBlockedURLs", {"urls": ["*authorities/public*"]}
        )
        cls.wait = WebDriverWait(cls.driver, WAIT_SECONDS)

    @classmethod
    def tearDownClass(cls):
        driver = getattr(cls, "driver", None)
        if driver:
            driver.quit()

    def open_path(self, path: str):
        self.driver.get(urljoin(f"{BASE_URL}/", path.lstrip("/")))

    def find_heading(self, text: str):
        return self.wait.until(
            EC.visibility_of_element_located(
                (By.XPATH, f"//h1[normalize-space()={text!r}]")
            )
        )

    def test_homepage_signup_opens_citizen_registration(self):
        self.open_path("/")
        self.wait.until(EC.title_contains("SamadhanAI"))
        self.wait.until(EC.element_to_be_clickable((By.LINK_TEXT, "Sign up"))).click()

        self.find_heading("Create Citizen Account")
        self.assertTrue(self.driver.current_url.endswith("/auth/register"))

    def test_citizen_registration_fields_and_validation(self):
        self.open_path("/auth/register")
        self.find_heading("Create Citizen Account")

        form = self.driver.find_element(By.CSS_SELECTOR, "main form")
        self.assertEqual(form.find_element(By.CSS_SELECTOR, "input[type='text']").get_attribute("required"), "true")
        email = form.find_element(By.CSS_SELECTOR, "input[type='email']")
        password = form.find_element(By.CSS_SELECTOR, "input[type='password']")
        self.assertEqual(email.get_attribute("required"), "true")
        self.assertEqual(password.get_attribute("minlength"), "8")
        self.assertEqual(password.get_attribute("maxlength"), "72")
        self.assertEqual(form.find_element(By.CSS_SELECTOR, "button[type='submit']").text.strip(), "Sign up as Citizen")
        self.assertEqual(self.driver.find_elements(By.CSS_SELECTOR, "main [role='tablist']"), [])

    def test_citizen_login_fields_password_visibility_and_register_link(self):
        self.open_path("/auth/login/user")
        self.find_heading("Citizen Portal Sign In")

        form = self.driver.find_element(By.CSS_SELECTOR, "main form")
        self.assertEqual(form.find_element(By.CSS_SELECTOR, "input[type='email']").get_attribute("required"), "true")
        password = form.find_element(By.CSS_SELECTOR, "input[type='password']")
        self.assertEqual(password.get_attribute("required"), "true")
        self.assertEqual(password.get_attribute("minlength"), "1")

        self.driver.find_element(By.CSS_SELECTOR, "button[aria-label='Show password']").click()
        self.assertEqual(form.find_element(By.CSS_SELECTOR, "input[type='text']").get_attribute("type"), "text")
        self.driver.find_element(By.CSS_SELECTOR, "button[aria-label='Hide password']").click()
        self.assertEqual(form.find_element(By.CSS_SELECTOR, "input[type='password']").get_attribute("type"), "password")

        self.driver.find_element(By.LINK_TEXT, "Create Citizen account").click()
        self.find_heading("Create Citizen Account")

    def test_officer_login_is_provisioned_and_has_three_tiers(self):
        self.open_path("/auth/login/user")
        self.find_heading("Citizen Portal Sign In")
        self.driver.find_element(By.XPATH, "//button[@role='tab' and .//span[normalize-space()='Admin Officer Login']]").click()

        self.wait.until(EC.visibility_of_element_located((By.XPATH, "//h2[normalize-space()='Officer Command Sign In']")))
        self.assertTrue(self.driver.find_element(By.XPATH, "//*[normalize-space()='No Self Sign Up']").is_displayed())
        self.assertEqual(
            [tab.text.splitlines()[0] for tab in self.driver.find_elements(By.CSS_SELECTOR, "main [aria-label='Administrative Hierarchy Level'] [role='tab']")],
            ["District", "Tahsil", "Local Bodies"],
        )


if __name__ == "__main__":
    unittest.main(verbosity=2)
