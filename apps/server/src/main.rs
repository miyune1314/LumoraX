#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let config = lumorax_server::Config::from_env()?;
    let server = lumorax_server::start(config).await?;
    println!("LumoraX control: {}", server.control_url);
    println!("OBS browser source: {}/output", server.base_url);
    tokio::signal::ctrl_c().await?;
    server.shutdown().await;
    Ok(())
}
