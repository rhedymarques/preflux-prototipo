@echo off
chcp 65001 >nul
title Preflux - Previsibilidade de Caixa
cls
echo ========================================================
echo   Preflux · Previsibilidade de Caixa para Pequenos Negocios
echo   Startup Independente - UFSCar Labs
echo ========================================================
echo.
echo Abrindo o Preflux no seu navegador padrao...
echo.

if exist "%~dp0preflux_app.html" (
    start "" "%~dp0preflux_app.html"
    echo [OK] O aplicativo foi iniciado com sucesso!
) else if exist "preflux_app.html" (
    start "" "preflux_app.html"
    echo [OK] O aplicativo foi iniciado com sucesso!
) else (
    echo [ERRO] O arquivo preflux_app.html nao foi encontrado nesta pasta.
    echo Certifique-se de que o arquivo iniciar_preflux.bat esta na mesma pasta do preflux_app.html.
    pause
    exit /b 1
)

echo.
echo Dica: Se quiser que o Preflux abra em janela propria (como app de desktop):
echo No Google Chrome ou Microsoft Edge, clique nos tres pontinhos do navegador e selecione:
echo   - "Instalar Preflux" ou "Criar atalho na Area de Trabalho".
echo.
timeout /t 4 >nul
exit
