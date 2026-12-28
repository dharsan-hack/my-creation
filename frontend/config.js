// Frontend API configuration.
// Automatically uses the same origin on localhost/127.0.0.1 for local development,
// and falls back to the deployed Render API URL in production.
(function () {
    const host = window.location.hostname;
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '';
    window.EVENT_API_URL = isLocal
        ? ''
        : 'https://my-creation-7rj9.onrender.com';
})();
