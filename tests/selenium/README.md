# Selenium browser smoke tests

These smoke tests cover the homepage-to-registration link, citizen login and registration forms, password visibility, and the provisioned officer login tiers. They do not submit credentials, create accounts, or require the backend API to be running.

## Run from VS Code

1. Open the repository folder in VS Code and install/select a Python interpreter with the Python extension. In this workspace, `backend/.venv` is available; select `backend/.venv/Scripts/python.exe`.
2. In a terminal, start the frontend:

   ```powershell
   cd frontend
   npm run dev
   ```

3. In another terminal, install the Selenium test dependency and run the suite from the repository root. For this Windows workspace:

   ```powershell
   & backend/.venv/Scripts/python.exe -m pip install -r tests/selenium/requirements.txt
   & backend/.venv/Scripts/python.exe -m unittest discover -s tests/selenium -v
   ```

   In Git Bash, use the same commands without PowerShell's `&`:

   ```bash
   backend/.venv/Scripts/python.exe -m pip install -r tests/selenium/requirements.txt
   backend/.venv/Scripts/python.exe -m unittest discover -s tests/selenium -v
   ```

The default browser is Chrome in headless mode. Selenium Manager downloads/resolves the matching driver when needed, and the test runner checks Selenium's driver cache if Manager is blocked. To use Edge, set `SELENIUM_BROWSER=edge` before running the tests. To watch the browser, set `SELENIUM_HEADLESS=0`.

Use the VS Code **Testing** view after selecting the interpreter and installing Selenium, or run **Tasks: Run Task → Selenium: run browser smoke tests**. The repository configures Python `unittest` discovery for `tests/selenium`.

## Environment options

- `SELENIUM_BASE_URL`: frontend URL; defaults to `http://127.0.0.1:3000`.
- `SELENIUM_BROWSER`: `chrome` (default) or `edge`.
- `SELENIUM_DRIVER_PATH`: optional path to a matching `chromedriver` or `msedgedriver` executable when Selenium Manager cannot download or run a driver.
- `SELENIUM_HEADLESS`: `1` (default) for headless, `0` for a visible browser.
- `SELENIUM_WAIT_SECONDS`: explicit wait timeout; defaults to `15`.

In PowerShell, set an option for the current terminal with `$env:SELENIUM_DRIVER_PATH = 'C:\path\to\chromedriver.exe'`. In Git Bash, use `export SELENIUM_DRIVER_PATH='/path/to/chromedriver.exe'`.
