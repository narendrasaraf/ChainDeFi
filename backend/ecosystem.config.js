module.exports = {
    apps: [{
        name: "pancred-api",
        script: "./index.js",
        instances: "max",
        exec_mode: "cluster",
        watch: false,
        env: {
            NODE_ENV: "development",
        },
        env_production: {
            NODE_ENV: "production",
        }
    }]
}
